import { encoding_for_model, Tiktoken, TiktokenModel } from 'tiktoken';

export interface TokenBudget {
    maxInputTokens: number;
    maxOutputTokens: number;
    reservedForPrompt: number;
    availableForContext: number;
}

export interface TokenCountResult {
    tokens: number;
    text: string;
    truncated: boolean;
}

export interface FileReadOptions {
    filePath: string;
    startLine?: number;
    endLine?: number;
    maxTokens?: number;
}

export interface BatchReadResult {
    filePath: string;
    content: string;
    tokens: number;
    startLine: number;
    endLine: number;
    totalLines: number;
    truncated: boolean;
}

export class TokenService {
    private encoder: Tiktoken | null = null;
    private modelName: TiktokenModel;

    constructor(modelName: string = 'gpt-4') {
        // Map common model names to tiktoken model names
        this.modelName = this.mapModelName(modelName);
        this.initializeEncoder();
    }

    /**
     * Map various model names to tiktoken compatible names
     */
    private mapModelName(modelName: string): TiktokenModel {
        const lowerName = modelName.toLowerCase();
        
        if (lowerName.includes('gpt-4')) {
            return 'gpt-4';
        } else if (lowerName.includes('gpt-3.5')) {
            return 'gpt-3.5-turbo';
        } else if (lowerName.includes('text-davinci')) {
            return 'text-davinci-003';
        }
        
        // Default to gpt-4 for unknown models
        return 'gpt-4';
    }

    /**
     * Initialize the tiktoken encoder
     */
    private initializeEncoder(): void {
        try {
            this.encoder = encoding_for_model(this.modelName);
        } catch (error) {
            console.error('Failed to initialize tiktoken encoder:', error);
            this.encoder = null;
        }
    }

    /**
     * Count tokens in a text string
     */
    public countTokens(text: string): number {
        if (!this.encoder) {
            // Fallback: rough estimation (1 token ≈ 4 characters)
            return Math.ceil(text.length / 4);
        }

        try {
            const tokens = this.encoder.encode(text);
            return tokens.length;
        } catch (error) {
            console.error('Error counting tokens:', error);
            return Math.ceil(text.length / 4);
        }
    }

    /**
     * Truncate text to fit within token limit
     */
    public truncateToTokenLimit(text: string, maxTokens: number): TokenCountResult {
        const totalTokens = this.countTokens(text);
        
        if (totalTokens <= maxTokens) {
            return {
                tokens: totalTokens,
                text: text,
                truncated: false
            };
        }

        // Binary search to find the right cutoff point
        let left = 0;
        let right = text.length;
        let bestCut = 0;

        while (left <= right) {
            const mid = Math.floor((left + right) / 2);
            const truncated = text.substring(0, mid);
            const tokens = this.countTokens(truncated);

            if (tokens <= maxTokens) {
                bestCut = mid;
                left = mid + 1;
            } else {
                right = mid - 1;
            }
        }

        const truncatedText = text.substring(0, bestCut);
        const actualTokens = this.countTokens(truncatedText);

        return {
            tokens: actualTokens,
            text: truncatedText,
            truncated: true
        };
    }

    /**
     * Split text into chunks that fit within token limit
     */
    public splitIntoChunks(text: string, maxTokensPerChunk: number, overlap: number = 100): string[] {
        const lines = text.split('\n');
        const chunks: string[] = [];
        let currentChunk: string[] = [];
        let currentTokens = 0;

        for (const line of lines) {
            const lineTokens = this.countTokens(line + '\n');
            
            if (currentTokens + lineTokens > maxTokensPerChunk && currentChunk.length > 0) {
                // Save current chunk
                chunks.push(currentChunk.join('\n'));
                
                // Start new chunk with overlap
                if (overlap > 0 && currentChunk.length > 0) {
                    const overlapLines: string[] = [];
                    let overlapTokens = 0;
                    
                    for (let i = currentChunk.length - 1; i >= 0; i--) {
                        const overlapLineTokens = this.countTokens(currentChunk[i] + '\n');
                        if (overlapTokens + overlapLineTokens <= overlap) {
                            overlapLines.unshift(currentChunk[i]);
                            overlapTokens += overlapLineTokens;
                        } else {
                            break;
                        }
                    }
                    
                    currentChunk = overlapLines;
                    currentTokens = overlapTokens;
                } else {
                    currentChunk = [];
                    currentTokens = 0;
                }
            }

            currentChunk.push(line);
            currentTokens += lineTokens;
        }

        // Add the last chunk if not empty
        if (currentChunk.length > 0) {
            chunks.push(currentChunk.join('\n'));
        }

        return chunks;
    }

    /**
     * Calculate optimal batch ranges for reading a file
     */
    public calculateBatchRanges(
        totalLines: number,
        maxTokensPerBatch: number,
        avgCharsPerLine: number = 80
    ): Array<{ start: number; end: number }> {
        // Estimate tokens per line (rough estimate: 1 token ≈ 4 chars)
        const estimatedTokensPerLine = Math.ceil(avgCharsPerLine / 4);
        
        // Calculate how many lines can fit in one batch
        const linesPerBatch = Math.max(1, Math.floor(maxTokensPerBatch / estimatedTokensPerLine));
        
        const ranges: Array<{ start: number; end: number }> = [];
        
        for (let start = 0; start < totalLines; start += linesPerBatch) {
            const end = Math.min(start + linesPerBatch, totalLines);
            ranges.push({ start: start + 1, end }); // 1-indexed
        }

        return ranges;
    }

    /**
     * Read file content in batches respecting token limits
     */
    public async readFileInBatches(
        fileContent: string,
        filePath: string,
        maxTokensPerBatch: number
    ): Promise<BatchReadResult[]> {
        const lines = fileContent.split('\n');
        const totalLines = lines.length;
        
        // Calculate average chars per line for better estimation
        const avgCharsPerLine = fileContent.length / totalLines;
        
        // Get batch ranges
        const ranges = this.calculateBatchRanges(totalLines, maxTokensPerBatch, avgCharsPerLine);
        
        const results: BatchReadResult[] = [];

        for (const range of ranges) {
            const batchLines = lines.slice(range.start - 1, range.end);
            const batchContent = batchLines.join('\n');
            const tokens = this.countTokens(batchContent);
            
            // If this batch exceeds the limit, truncate it
            let finalContent = batchContent;
            let truncated = false;
            
            if (tokens > maxTokensPerBatch) {
                const truncateResult = this.truncateToTokenLimit(batchContent, maxTokensPerBatch);
                finalContent = truncateResult.text;
                truncated = true;
            }

            results.push({
                filePath,
                content: finalContent,
                tokens: this.countTokens(finalContent),
                startLine: range.start,
                endLine: range.end,
                totalLines,
                truncated
            });
        }

        return results;
    }

    /**
     * Calculate token budget based on model limits
     */
    public calculateTokenBudget(
        maxInputTokens: number,
        maxOutputTokens: number,
        promptOverhead: number = 1000
    ): TokenBudget {
        const reservedForPrompt = promptOverhead;
        const availableForContext = maxInputTokens - reservedForPrompt - maxOutputTokens;

        return {
            maxInputTokens,
            maxOutputTokens,
            reservedForPrompt,
            availableForContext: Math.max(0, availableForContext)
        };
    }

    /**
     * Format token count as human-readable string
     */
    public formatTokenCount(tokens: number): string {
        if (tokens < 1000) {
            return `${tokens} tokens`;
        } else if (tokens < 1000000) {
            return `${(tokens / 1000).toFixed(2)}K tokens`;
        } else {
            return `${(tokens / 1000000).toFixed(2)}M tokens`;
        }
    }

    /**
     * Check if content fits within token budget
     */
    public fitsInBudget(content: string, budget: TokenBudget): boolean {
        const tokens = this.countTokens(content);
        return tokens <= budget.availableForContext;
    }

    /**
     * Get statistics about token usage
     */
    public getTokenStats(texts: string[]): {
        total: number;
        average: number;
        max: number;
        min: number;
    } {
        const tokenCounts = texts.map(text => this.countTokens(text));
        
        return {
            total: tokenCounts.reduce((sum, count) => sum + count, 0),
            average: tokenCounts.reduce((sum, count) => sum + count, 0) / tokenCounts.length,
            max: Math.max(...tokenCounts),
            min: Math.min(...tokenCounts)
        };
    }

    /**
     * Cleanup encoder resources
     */
    public dispose(): void {
        if (this.encoder) {
            this.encoder.free();
            this.encoder = null;
        }
    }
}
