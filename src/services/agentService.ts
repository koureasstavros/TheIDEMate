import * as vscode from 'vscode';
import { ModelConfig } from './modelService';
import { TokenService, TokenBudget } from './tokenService';
import { AzureProvider } from '../providers/azureProvider';
import { TemplateService } from './templateService';

// ============================================================================
// Core Interfaces
// ============================================================================

interface PlanStep {
    stepNumber: number;
    description: string;
    action: string;
    parameters?: Record<string, any>;
}

interface ExecutionStep {
    stepNumber: number;
    description: string;
    action: string;
    result: string;
    success: boolean;
}

interface ActionResult {
    success: boolean;
    data: string;
}

interface ActionHandler {
    execute: (params: Record<string, any>) => Promise<string>;
}

// ============================================================================
// Action Registry
// ============================================================================

class ActionRegistry {
    private handlers = new Map<string, ActionHandler>();

    register(action: string, handler: ActionHandler): void {
        this.handlers.set(action, handler);
    }

    async execute(action: string, params: Record<string, any>): Promise<ActionResult> {
        const handler = this.handlers.get(action);
        if (!handler) {
            return {
                success: false,
                data: `Action "${action}" is not implemented`
            };
        }

        try {
            const result = await handler.execute(params);
            return { success: true, data: result };
        } catch (error) {
            return {
                success: false,
                data: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
    }

    has(action: string): boolean {
        return this.handlers.has(action);
    }

    getAvailableActions(): string[] {
        return Array.from(this.handlers.keys());
    }
}

// ============================================================================
// File System Utilities
// ============================================================================

class FileSystemUtils {
    static getWorkspaceUri(): vscode.Uri {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            throw new Error('No workspace folder open');
        }
        return workspaceFolders[0].uri;
    }

    static async getFileUri(filePath: string): Promise<vscode.Uri> {
        return vscode.Uri.joinPath(this.getWorkspaceUri(), filePath);
    }

    static async fileExists(filePath: string): Promise<boolean> {
        try {
            const fileUri = await this.getFileUri(filePath);
            await vscode.workspace.fs.stat(fileUri);
            return true;
        } catch {
            return false;
        }
    }

    static async getRelativePath(uri: vscode.Uri): Promise<string> {
        return vscode.workspace.asRelativePath(uri);
    }

    static async getFileStats(uri: vscode.Uri): Promise<string> {
        try {
            const stat = await vscode.workspace.fs.stat(uri);
            const sizeKB = (stat.size / 1024).toFixed(2);
            const modified = new Date(stat.mtime).toLocaleString();
            return `Size: ${sizeKB} KB | Modified: ${modified}`;
        } catch {
            return 'Stats unavailable';
        }
    }

    static extractFilePathFromResult(result: string): string | null {
        // Enhanced patterns to match various response formats
        const patterns = [
            // Specific markers used by our own output
            /📄\s+File:\s*["']?([^\n"']+\.[a-zA-Z0-9]+)["']?/i, // "📄 File: path/to/file.ext"
            /📄\s+([^\n\s()]+\.[a-zA-Z0-9]+)(?:\s+→\s+([^\n]+))?/, // "📄 file.ext → full/path/file.ext" or "📄 path/to/file.ext"
            
            // Generic file references
            /File:\s*["']?([^\n"']+\.[a-zA-Z0-9]+)["']?/i, // "File: path/to/file.ext"
            /created file:\s*["']?([^\n"']+\.[a-zA-Z0-9]+)["']?/i, // "created file: path"
            /modified file:\s*["']?([^\n"']+\.[a-zA-Z0-9]+)["']?/i, // "modified file: path"
            
            // Path with arrow notation (from our LIST_DIRECTORY output)
            /→\s+([^\n\s]+\.[a-zA-Z0-9]+)/i, // "→ path/to/file.ext"
            
            // File paths in quotes or backticks
            /["'`]([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)["'`]/i, // "path/to/file.ext" or `path/to/file.ext`
            
            // Generic path with directory separator (Unix or Windows)
            /([a-zA-Z0-9_\-./\\]+[/\\][a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)/i, // path/to/file.ext or path\to\file.ext
            
            // Simple filename with extension (fallback, least specific)
            /\b([a-zA-Z0-9_\-]+\.[a-zA-Z0-9]{1,10})\b/i // filename.ext
        ];

        for (const pattern of patterns) {
            const match = result.match(pattern);
            if (match) {
                // For patterns that capture the arrow notation, prefer the full path after the arrow
                const extractedPath = match[2] || match[1];
                const trimmedPath = extractedPath.trim();
                
                // Validate that it looks like a real file path (not too short, has valid characters)
                if (trimmedPath.length > 2 && !trimmedPath.includes(' ') && trimmedPath.includes('.')) {
                    // Normalize path separators to forward slash
                    return trimmedPath.replace(/\\/g, '/');
                }
            }
        }

        return null;
    }
}

// ============================================================================
// Provider Factory
// ============================================================================

class ProviderFactory {
    static createProvider(selectedModel: any): AzureProvider | null {
        if (selectedModel.provider === 'azure') {
            // Get maxHistoryItems and temperature settings
            const config = vscode.workspace.getConfiguration('the-ide-mate');
            const settings = config.get<any>('settings') || {};
            const maxHistoryItems = settings.maxHistoryItems || 50;
            const temperature = settings.temperature !== undefined ? settings.temperature : 0.7;

            // Get timeout settings - check model-specific overrides first, then general settings
            const streamingTimeout = selectedModel.streamingTimeout !== undefined 
                ? selectedModel.streamingTimeout 
                : (settings.streamingTimeout || 120);
            const nonStreamingTimeout = selectedModel.nonStreamingTimeout !== undefined 
                ? selectedModel.nonStreamingTimeout 
                : (settings.nonStreamingTimeout || 60);

            return new AzureProvider(
                selectedModel.url,
                selectedModel.key,
                maxHistoryItems,
                temperature,
                selectedModel.deploymentName,
                selectedModel.apiVersion,
                selectedModel.deploymentType,
                streamingTimeout,
                nonStreamingTimeout
            );
        }

        // Add support for other providers in the future
        return null;
    }
}

// ============================================================================
// Context Manager
// ============================================================================

class ContextManager {
    private workingFiles = new Map<string, string>();
    private executionHistory: ExecutionStep[] = [];

    trackFile(filePath: string, action: 'CREATED' | 'MODIFIED'): void {
        this.workingFiles.set(filePath, action);
    }

    getMostRecentFile(): string | null {
        if (this.workingFiles.size === 0) {
            return null;
        }
        const entries = Array.from(this.workingFiles.entries());
        return entries[entries.length - 1][0];
    }

    addExecutionStep(step: ExecutionStep): void {
        this.executionHistory.push(step);
    }

    getExecutionHistory(): ExecutionStep[] {
        return this.executionHistory;
    }

    getRecentSteps(count: number = 10): ExecutionStep[] {
        return this.executionHistory.slice(-count);
    }

    buildContextInfo(userMessage: string): string {
        let contextInfo = '';

        const contextualRefs = [
            'the file', 'that file', 'the new file', 'the previous file',
            'the generated file', 'it', 'this file', 'above file',
            'the previous generated file', 'newly created', 'just created'
        ];
        const hasContextualRef = contextualRefs.some(ref =>
            userMessage.toLowerCase().includes(ref)
        );

        const mostRecentFile = this.getMostRecentFile();

        if (this.workingFiles.size > 0) {
            contextInfo += '\n\n=== PREVIOUSLY WORKED FILES (USE THESE EXACT PATHS) ===\n';
            contextInfo += 'These are files that were created or modified in previous steps of this conversation:\n\n';
            
            for (const [filePath, action] of this.workingFiles.entries()) {
                const isMostRecent = filePath === mostRecentFile;
                contextInfo += `- "${filePath}" (${action})${isMostRecent ? ' ⭐ MOST RECENT' : ''}\n`;
            }

            contextInfo += '\n⚠️ CRITICAL CONTEXT RULES:\n';
            contextInfo += '1. If the user says "the new file", "the previous file", "that file", "the generated file", etc., they are referring to the MOST RECENTLY created/modified file above\n';
            contextInfo += '2. If the user wants to modify/update any of these files, you MUST:\n';
            contextInfo += '   - Use MODIFY_FILE action (NOT CREATE_FILE)\n';
            contextInfo += '   - Copy the exact file path from above (in quotes)\n';
            contextInfo += '   - Do NOT use placeholders or modify the path in any way\n';
            contextInfo += '3. When user mentions fixing/adding to "the file" without naming it, default to the LAST file in the list above\n';

            if (hasContextualRef && mostRecentFile) {
                contextInfo += `\n🎯 EXPLICIT FILE RESOLUTION:\n`;
                contextInfo += `The user's request contains a contextual reference (like "the file" or "it").\n`;
                contextInfo += `This refers to: "${mostRecentFile}"\n`;
                contextInfo += `You MUST use this exact path in your plan.\n`;
            }
        }

        if (this.executionHistory.length > 0) {
            contextInfo += '\n\n=== PREVIOUS EXECUTION HISTORY ===\n';
            contextInfo += 'Recent actions taken in this conversation:\n\n';
            
            const recentSteps = this.getRecentSteps();
            let lastFilePath = '';
            
            for (const step of recentSteps) {
                const isFileOp = ['CREATE_FILE', 'MODIFY_FILE', 'READ_FILE'].includes(step.action);
                let filePath = '';

                if (isFileOp) {
                    const pathMatch = step.result.match(/(?:File:|created file:|modified file:)\s*["']?([^"'\n]+?)["']?\s*(?:\n|$)/i);
                    if (pathMatch) {
                        filePath = pathMatch[1].trim();
                    }
                }

                if (filePath && filePath !== lastFilePath) {
                    contextInfo += `\n📁 Working on: "${filePath}"\n`;
                    lastFilePath = filePath;
                }

                contextInfo += `  ${step.stepNumber}. ${step.description} (${step.action}) - ${step.success ? '✅' : '❌'}\n`;

                if (isFileOp && step.success) {
                    const preview = step.result.substring(0, 150).replace(/\n/g, ' ');
                    contextInfo += `     → ${preview}...\n`;
                }
            }

            if (lastFilePath) {
                contextInfo += `\n⭐ MOST RECENT FILE: "${lastFilePath}"\n`;
                contextInfo += '   ↳ If the user refers to "the file", "that file", "the new file", etc., this is what they mean!\n';
            }
        }

        return contextInfo;
    }

    clear(): void {
        this.workingFiles.clear();
        this.executionHistory = [];
    }
}

// ============================================================================
// Plan Manager
// ============================================================================

class PlanManager {
    constructor(
        private azureService: AzureProvider,
        private modelConfig: ModelConfig,
        private contextManager: ContextManager
    ) {}

    async createPlan(userMessage: string): Promise<PlanStep[]> {
        const contextInfo = this.contextManager.buildContextInfo(userMessage);
        const planningTemplate = this.buildPlanningTemplate(userMessage, contextInfo);

        try {
            const response = await this.azureService.sendMessage(planningTemplate, this.modelConfig);
            return this.parsePlan(response);
        } catch (error) {
            console.error('Failed to create plan:', error);
            return [];
        }
    }

    async evaluateAndModifyPlan(
        userMessage: string,
        originalPlan: PlanStep[],
        currentStepIndex: number,
        executionHistory: ExecutionStep[]
    ): Promise<PlanStep[] | null> {
        const executionContext = this.buildExecutionContext(executionHistory);
        const remainingPlanContext = this.buildRemainingPlanContext(originalPlan, currentStepIndex);
        const evaluationPrompt = this.buildEvaluationPrompt(
            userMessage,
            executionContext,
            remainingPlanContext,
            currentStepIndex
        );

        try {
            const response = await this.azureService.sendMessage(evaluationPrompt, this.modelConfig);

            if (response.trim().toUpperCase().includes('NO_CHANGES_NEEDED')) {
                return null;
            }

            const modifiedSteps = this.parsePlan(response);
            if (modifiedSteps.length > 0) {
                let nextStepNumber = currentStepIndex + 2;
                for (const step of modifiedSteps) {
                    step.stepNumber = nextStepNumber++;
                }
                return modifiedSteps;
            }

            return null;
        } catch (error) {
            console.error('Failed to evaluate and modify plan:', error);
            return null;
        }
    }

    updateStepParameters(currentStep: PlanStep, currentIndex: number): void {
        if (!currentStep.parameters) {
            return;
        }

        const previousResults = this.contextManager.getExecutionHistory().slice(0, currentIndex);

        for (const [paramKey, paramValue] of Object.entries(currentStep.parameters)) {
            if (typeof paramValue !== 'string') {
                continue;
            }

            // Handle placeholder pattern: REPLACE_WITH_EXACT_PATH_FROM_STEP_X
            const placeholderMatch = paramValue.match(/REPLACE_WITH_EXACT_PATH_FROM_STEP_(\d+)/i);
            if (placeholderMatch) {
                const referencedStepNumber = parseInt(placeholderMatch[1], 10);
                const referencedStep = previousResults.find(s => s.stepNumber === referencedStepNumber);

                if (referencedStep && referencedStep.success) {
                    const filePath = FileSystemUtils.extractFilePathFromResult(referencedStep.result);
                    if (filePath) {
                        const resolvedValue = this.resolvePathReference(paramKey, filePath);
                        currentStep.parameters[paramKey] = resolvedValue;
                        console.log(`Agent: Updated ${paramKey} from placeholder to: ${resolvedValue}`);
                    } else {
                        console.warn(`Agent: Failed to extract file path from step ${referencedStepNumber}. Result preview: ${referencedStep.result.substring(0, 200)}`);
                    }
                }
            }

            // Handle compound pattern: "directory from step X/filename.ext"
            const compoundMatch = paramValue.match(/(directory|dir|folder)\s+from\s+step\s+(\d+)\/(.+)/i);
            if (compoundMatch) {
                const referencedStepNumber = parseInt(compoundMatch[2], 10);
                const appendPath = compoundMatch[3];
                const referencedStep = previousResults.find(s => s.stepNumber === referencedStepNumber);

                if (referencedStep && referencedStep.success) {
                    const filePath = FileSystemUtils.extractFilePathFromResult(referencedStep.result);
                    if (filePath) {
                        const directory = this.extractDirectoryFromPath(filePath);
                        const resolvedValue = `${directory}/${appendPath}`;
                        currentStep.parameters[paramKey] = resolvedValue;
                        console.log(`Agent: Updated ${paramKey} from compound reference to: ${resolvedValue}`);
                    } else {
                        console.warn(`Agent: Failed to extract directory from step ${referencedStepNumber}. Result preview: ${referencedStep.result.substring(0, 200)}`);
                    }
                }
                continue; // Skip the regular step reference pattern below
            }

            // Handle step reference pattern: "path from step X", "directory from step X", or "content from step X"
            const stepRefMatch = paramValue.match(/(path|directory|dir|folder|content)\s+from\s+step\s+(\d+)/i);
            if (stepRefMatch) {
                const referenceType = stepRefMatch[1].toLowerCase();
                const referencedStepNumber = parseInt(stepRefMatch[2], 10);
                const referencedStep = previousResults.find(s => s.stepNumber === referencedStepNumber);

                if (referencedStep && referencedStep.success) {
                    let resolvedValue: string;
                    
                    if (referenceType === 'content') {
                        // Extract file content from READ_FILE action result
                        resolvedValue = this.extractContentFromResult(referencedStep.result);
                        if (resolvedValue) {
                            currentStep.parameters[paramKey] = resolvedValue;
                            console.log(`Agent: Updated ${paramKey} from step reference (${referenceType}) - extracted ${resolvedValue.length} characters of content`);
                        } else {
                            console.warn(`Agent: Failed to extract content from step ${referencedStepNumber}. Result preview: ${referencedStep.result.substring(0, 200)}`);
                        }
                    } else {
                        // Handle path/directory references
                        const filePath = FileSystemUtils.extractFilePathFromResult(referencedStep.result);
                        if (filePath) {
                            // Determine what to extract based on reference type and parameter name
                            if (referenceType === 'directory' || referenceType === 'dir' || 
                                referenceType === 'folder' || paramKey.toLowerCase().includes('dir')) {
                                // Extract directory from file path
                                resolvedValue = this.extractDirectoryFromPath(filePath);
                            } else {
                                // Use the full path
                                resolvedValue = filePath;
                            }
                            
                            currentStep.parameters[paramKey] = resolvedValue;
                            console.log(`Agent: Updated ${paramKey} from step reference (${referenceType}) to: ${resolvedValue}`);
                        } else {
                            console.warn(`Agent: Failed to extract path from step ${referencedStepNumber}. Result preview: ${referencedStep.result.substring(0, 200)}`);
                        }
                    }
                }
            }
        }
    }

    /**
     * Resolve a path reference based on the parameter name
     * If the parameter is asking for a directory, extract the directory from the file path
     */
    private resolvePathReference(paramKey: string, filePath: string): string {
        const paramLower = paramKey.toLowerCase();
        
        // Check if parameter name suggests we need a directory
        if (paramLower.includes('dir') || paramLower.includes('folder') || paramLower === 'path') {
            return this.extractDirectoryFromPath(filePath);
        }
        
        // Otherwise return the full file path
        return filePath;
    }

    /**
     * Extract directory path from a file path
     * Examples:
     *   "attentions/mha.py" -> "attentions"
     *   "src/utils/helper.ts" -> "src/utils"
     *   "file.txt" -> "." (current directory)
     */
    private extractDirectoryFromPath(filePath: string): string {
        const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
        
        if (lastSlash > 0) {
            return filePath.substring(0, lastSlash);
        }
        
        // File is in root directory
        return '.';
    }

    /**
     * Extract file content from READ_FILE action result
     * Looks for content between "Content:" and the end, or between code blocks
     */
    private extractContentFromResult(result: string): string {
        // Pattern 1: Look for "Content:" followed by the actual content
        const contentMatch = result.match(/Content:\s*\n([\s\S]*?)(?:\n\n---|\n\n\*\*|$)/i);
        if (contentMatch) {
            return contentMatch[1].trim();
        }

        // Pattern 2: Look for content in code blocks (```...```)
        const codeBlockMatch = result.match(/```[\s\S]*?\n([\s\S]*?)\n```/);
        if (codeBlockMatch) {
            return codeBlockMatch[1].trim();
        }

        // Pattern 3: If result looks like it's mostly content (no metadata), return it as-is
        // This handles cases where the result is just the raw file content
        const lines = result.split('\n');
        if (lines.length > 5) {
            // Skip first few lines if they look like metadata
            let startIndex = 0;
            for (let i = 0; i < Math.min(10, lines.length); i++) {
                const line = lines[i].toLowerCase();
                if (line.includes('content:') || line.includes('code:')) {
                    startIndex = i + 1;
                    break;
                }
                if (line.includes('file:') || line.includes('language:') || line.includes('lines:')) {
                    continue; // Skip metadata lines
                } else if (line.trim().length > 0 && !line.includes('📄') && !line.includes('Size:')) {
                    // Found actual content
                    startIndex = i;
                    break;
                }
            }
            
            if (startIndex < lines.length) {
                return lines.slice(startIndex).join('\n').trim();
            }
        }

        // Fallback: return the entire result (might be the raw content)
        return result.trim();
    }

    private buildPlanningTemplate(userMessage: string, contextInfo: string): string {
        return TemplateService.getPlanningTemplate(userMessage, contextInfo);
    }

    private buildExecutionContext(executionHistory: ExecutionStep[]): string {
        let context = '=== EXECUTION RESULTS SO FAR ===\n\n';
        
        for (const step of executionHistory.slice(Math.max(0, executionHistory.length - 3))) {
            context += `Step ${step.stepNumber}: ${step.description}\n`;
            context += `Action: ${step.action}\n`;
            context += `Status: ${step.success ? '✅ Success' : '❌ Failed'}\n`;
            const resultPreview = step.result.substring(0, 1000);
            context += `Result: ${resultPreview}${step.result.length > 1000 ? '...(truncated)' : ''}\n\n`;
        }

        return context;
    }

    private buildRemainingPlanContext(originalPlan: PlanStep[], currentStepIndex: number): string {
        const remainingSteps = originalPlan.slice(currentStepIndex + 1);
        let context = '=== REMAINING PLANNED STEPS ===\n\n';
        
        for (const step of remainingSteps) {
            context += `Step ${step.stepNumber}: ${step.description}\n`;
            context += `Action: ${step.action}\n`;
            if (step.parameters) {
                context += `Parameters: ${JSON.stringify(step.parameters, null, 2)}\n`;
            }
            context += '\n';
        }

        return context;
    }

    private buildEvaluationPrompt(
        userMessage: string,
        executionContext: string,
        remainingPlanContext: string,
        currentStepIndex: number
    ): string {
        return TemplateService.getEvaluationTemplate(
            userMessage,
            executionContext,
            remainingPlanContext,
            String(currentStepIndex + 2)
        );
    }

    private parsePlan(response: string): PlanStep[] {
        try {
            const jsonMatch = response.match(/```json\s*\n?([\s\S]*?)\n?```/) ||
                              response.match(/```\s*\n?([\s\S]*?)\n?```/);
            
            let jsonStr = jsonMatch ? jsonMatch[1].trim() : response;
            
            const arrayStart = jsonStr.indexOf('[');
            const arrayEnd = jsonStr.lastIndexOf(']');
            
            if (arrayStart !== -1 && arrayEnd !== -1) {
                jsonStr = jsonStr.substring(arrayStart, arrayEnd + 1);
            }

            const plan = JSON.parse(jsonStr);
            
            if (Array.isArray(plan)) {
                return plan;
            }
            
            return [];
        } catch (error) {
            console.error('Failed to parse plan:', error);
            return [{
                stepNumber: 1,
                description: 'Analyze the current workspace',
                action: 'LIST_FILES',
                parameters: {}
            }];
        }
    }
}


// ============================================================================
// Main Agent Service
// ============================================================================

export class AgentService {
    private azureService: AzureProvider;
    private modelConfig: ModelConfig;
    private tokenService: TokenService;
    private tokenBudget: TokenBudget;
    private progressCallback?: (message: string) => void;
    
    private actionRegistry: ActionRegistry;
    private contextManager: ContextManager;
    private planManager: PlanManager;

    constructor(modelConfig: ModelConfig, progressCallback?: (message: string) => void) {
        // Create provider using factory
        const provider = ProviderFactory.createProvider(modelConfig);
        if (!provider) {
            throw new Error(`Provider "${modelConfig.provider}" is not supported`);
        }
        
        this.azureService = provider;
        this.modelConfig = modelConfig;
        this.progressCallback = progressCallback;
        
        // Initialize token service
        this.tokenService = new TokenService(modelConfig.name);
        this.tokenBudget = this.tokenService.calculateTokenBudget(
            modelConfig.inputTokenLimit || 8192,
            modelConfig.outputTokenLimit || 4096,
            1000
        );
        
        // Initialize managers
        this.contextManager = new ContextManager();
        this.planManager = new PlanManager(provider, modelConfig, this.contextManager);
        this.actionRegistry = new ActionRegistry();
        
        // Register all action handlers
        this.registerActionHandlers();
        
        // Calculate actual token usage from conversation history
        const historyTokens = this.calculateConversationTokens();
        const remainingTokens = Math.max(0, this.tokenBudget.availableForContext - historyTokens);
        const usagePercent = ((historyTokens / this.tokenBudget.availableForContext) * 100).toFixed(1);
        
        if (historyTokens > 0) {
            this.reportProgress(`📊 Token Budget: ${this.tokenService.formatTokenCount(remainingTokens)} remaining of ${this.tokenService.formatTokenCount(this.tokenBudget.availableForContext)} (${usagePercent}% used by conversation history)`);
        } else {
            this.reportProgress(`📊 Token Budget: ${this.tokenService.formatTokenCount(this.tokenBudget.availableForContext)} available for context`);
        }
    }

    private registerActionHandlers(): void {
        this.actionRegistry.register('GET_ACTIVE_FILE', {
            execute: async () => this.getActiveFile()
        });

        this.actionRegistry.register('LIST_FILES', {
            execute: async (params) => this.listFiles(params.pattern || '**/*')
        });

        this.actionRegistry.register('LIST_DIRECTORY', {
            execute: async (params) => this.listDirectory(params.path, params.recursive)
        });

        this.actionRegistry.register('READ_FILE', {
            execute: async (params) => this.readFile(params.filePath, params.startLine, params.endLine, params.maxTokens)
        });

        this.actionRegistry.register('READ_MULTIPLE_FILES', {
            execute: async (params) => this.readMultipleFiles(params.filePaths || [], params.prioritize)
        });

        this.actionRegistry.register('SEARCH_CODE', {
            execute: async (params) => this.searchCode(params.query)
        });

        this.actionRegistry.register('ANALYZE', {
            execute: async (params) => this.analyzeData(params.data || 'No data provided')
        });

        this.actionRegistry.register('CREATE_FILE', {
            execute: async (params) => {
                let content = params.content;
                
                // Normalize content string to handle whitespace and case variations
                const normalizedContent = typeof content === 'string' ? content.trim().toUpperCase() : '';
                
                if (normalizedContent === 'GENERATE' || normalizedContent === '"GENERATE"' || normalizedContent === "'GENERATE'") {
                    content = await this.generateCode(params.requirements || 'Generate code', this.buildContextForGeneration());
                } else if (normalizedContent === 'MODIFY' || normalizedContent === '"MODIFY"' || normalizedContent === "'MODIFY'") {
                    content = await this.modifyCode(params.requirements || 'Modify code', this.buildContextForGeneration());
                } else if (!content || normalizedContent === 'GENERATE' || content === 'GENERATE') {
                    // Fallback: If content is empty, null, or literally "GENERATE", generate code
                    content = await this.generateCode(params.requirements || 'Generate code', this.buildContextForGeneration());
                }
                
                const result = await this.createFile(params.filePath, content);
                if (params.filePath) {
                    this.contextManager.trackFile(params.filePath, 'CREATED');
                }
                return result;
            }
        });

        this.actionRegistry.register('MODIFY_FILE', {
            execute: async (params) => {
                let content = params.content;
                
                // Normalize content string to handle whitespace and case variations
                const normalizedContent = typeof content === 'string' ? content.trim().toUpperCase() : '';
                
                if (normalizedContent === 'GENERATE' || normalizedContent === '"GENERATE"' || normalizedContent === "'GENERATE'") {
                    content = await this.generateCode(params.requirements || 'Generate code', this.buildContextForGeneration());
                } else if (normalizedContent === 'MODIFY' || normalizedContent === '"MODIFY"' || normalizedContent === "'MODIFY'") {
                    content = await this.modifyCode(params.requirements || 'Modify code', this.buildContextForGeneration());
                } else if (!content || normalizedContent === 'GENERATE' || content === 'GENERATE') {
                    // Fallback: If content is empty, null, or literally "GENERATE", generate code
                    content = await this.generateCode(params.requirements || 'Generate code', this.buildContextForGeneration());
                }
                
                const result = await this.modifyFile(params.filePath, content);
                if (params.filePath) {
                    this.contextManager.trackFile(params.filePath, 'MODIFIED');
                }
                return result;
            }
        });

        this.actionRegistry.register('GENERATE_CODE', {
            execute: async (params) => this.generateCode(params.requirements || 'Generate code', params.context)
        });

        this.actionRegistry.register('MODIFY_CODE', {
            execute: async (params) => this.modifyCode(params.requirements || 'Modify code', params.context)
        });

        this.actionRegistry.register('EXECUTE_COMMAND', {
            execute: async (params) => this.executeCommand(params.commandId, params.args)
        });
    }

    /**
     * Main agent execution - creates plan and executes it
     */
    public async execute(userMessage: string): Promise<string> {
        try {
            // Step 1: Create a plan
            this.reportProgress('🔍 Analyzing request and creating execution plan...');
            const plan = await this.planManager.createPlan(userMessage);
            
            if (plan.length === 0) {
                return 'I was unable to create a plan for this request. Could you please provide more specific details?';
            }

            this.reportProgress(`📋 Plan created with ${plan.length} steps`);
            this.reportPlan(plan);

            // Step 2: Execute each step of the plan
            for (let i = 0; i < plan.length; i++) {
                const step = plan[i];
                
                console.log(`Agent: Starting step ${i + 1}/${plan.length}: ${step.description}`);
                
                // Update step parameters based on previous results
                this.planManager.updateStepParameters(step, i);
                
                // Report step start
                this.reportStepStart(step);
                
                // Execute the step
                const result = await this.actionRegistry.execute(step.action, step.parameters || {});
                
                console.log(`Agent: Step ${i + 1} completed with success=${result.success}`);
                
                const executionStep: ExecutionStep = {
                    stepNumber: step.stepNumber,
                    description: step.description,
                    action: step.action,
                    result: result.data,
                    success: result.success
                };
                
                this.contextManager.addExecutionStep(executionStep);

                // Report step result
                this.reportStepResult(step, result);

                // Evaluate and modify remaining steps if needed
                if (i < plan.length - 1) {
                    try {
                        this.reportProgress(`🔄 Evaluating if plan needs adjustment...\n\n`);
                        const modifiedSteps = await this.planManager.evaluateAndModifyPlan(
                            userMessage,
                            plan,
                            i,
                            this.contextManager.getExecutionHistory()
                        );
                        
                        if (modifiedSteps && modifiedSteps.length > 0) {
                            plan.splice(i + 1, plan.length - i - 1, ...modifiedSteps);
                            this.reportPlanModification(modifiedSteps, i);
                        } else {
                            this.reportProgress(`✓ Plan remains unchanged, continuing with next step...\n\n`);
                        }
                    } catch (evalError) {
                        this.reportProgress(`⚠️ Plan evaluation failed, continuing with original plan: ${evalError instanceof Error ? evalError.message : 'Unknown error'}\n\n`);
                        console.error('Plan evaluation error:', evalError);
                    }
                }
            }

            // Step 3: Generate final summary
            const summary = await this.generateSummary(userMessage, this.contextManager.getExecutionHistory());
            this.reportProgress(`## 🎯 Summary\n\n${summary}`);

            return '✅ Agent execution completed. See results above.';

        } catch (error) {
            return `Agent execution failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    private reportPlan(plan: PlanStep[]): void {
        let planOutput = `## 📋 Execution Plan\n\n`;
        planOutput += plan.map(s => `${s.stepNumber}. ${s.description}`).join('\n');
        planOutput += '\n\n---\n\n';
        this.reportProgress(planOutput);
    }

    private reportStepStart(step: PlanStep): void {
        let stepOutput = `### ⚙️ Step ${step.stepNumber}: ${step.description}\n\n`;
        stepOutput += `**Action:** ${step.action}\n`;
        stepOutput += `**Status:** ⏳ Running...\n\n`;
        this.reportProgress(stepOutput);
    }

    private reportStepResult(step: PlanStep, result: ActionResult): void {
        let stepOutput = `### ✓ Step ${step.stepNumber}: ${step.description}\n\n`;
        stepOutput += `**Action:** ${step.action}\n`;
        stepOutput += `**Status:** ${result.success ? '✅ Success' : '❌ Failed'}\n\n`;
        
        if (result.success) {
            const truncatedResult = result.data.length > 1500 
                ? result.data.substring(0, 1500) + '\n\n...(truncated)'
                : result.data;
            stepOutput += `**Result:**\n\n${truncatedResult}\n\n`;
        } else {
            stepOutput += `**Error:**\n\n${result.data}\n\n`;
        }
        
        stepOutput += '---\n\n';
        this.reportProgress(stepOutput);
    }

    private reportPlanModification(modifiedSteps: PlanStep[], currentIndex: number): void {
        let planUpdateOutput = `\n🔄 **Plan Updated Based on Results**\n\n`;
        planUpdateOutput += `Remaining steps have been adjusted:\n`;
        modifiedSteps.forEach((s, idx) => {
            planUpdateOutput += `${currentIndex + idx + 2}. ${s.description}\n`;
        });
        planUpdateOutput += `\n---\n\n`;
        this.reportProgress(planUpdateOutput);
    }

    private buildContextForGeneration(): string {
        let context = 'Context from previous execution steps:\n\n';
        
        for (const step of this.contextManager.getExecutionHistory()) {
            context += `Step ${step.stepNumber}: ${step.description}\n`;
            context += `Action: ${step.action}\n`;
            context += `Result: ${step.result}\n\n`;
        }
        
        return context;
    }

    /**
     * Generate code based on requirements and context
     */
    private async generateCode(requirements: string, context?: string): Promise<string> {
        const prompt = TemplateService.getCodeGenerationTemplate(requirements, context || '');

        try {
            const generatedCode = await this.azureService.sendMessage(prompt, this.modelConfig);
            
            let cleanCode = generatedCode.trim();
            if (cleanCode.startsWith('```')) {
                cleanCode = cleanCode.replace(/^```[a-z]*\n/, '').replace(/\n```$/, '');
            }
            
            return cleanCode;
        } catch (error) {
            throw new Error(`Failed to generate code: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Modify existing code based on requirements and context
     */
    private async modifyCode(requirements: string, context?: string): Promise<string> {
        const prompt = TemplateService.getCodeModificationTemplate(requirements, context || '');

        try {
            const modifiedCode = await this.azureService.sendMessage(prompt, this.modelConfig);
            
            let cleanCode = modifiedCode.trim();
            if (cleanCode.startsWith('```')) {
                cleanCode = cleanCode.replace(/^```[a-z]*\n/, '').replace(/\n```$/, '');
            }
            
            return cleanCode;
        } catch (error) {
            throw new Error(`Failed to modify code: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Generate a summary based on execution results
     */
    private async generateSummary(userMessage: string, executionSteps: ExecutionStep[]): Promise<string> {
        let context = `Original Request: ${userMessage}\n\n`;
        context += `Execution Results:\n`;
        
        for (const step of executionSteps) {
            context += `\nStep ${step.stepNumber}: ${step.description}\n`;
            context += `Action: ${step.action}\n`;
            context += `Success: ${step.success}\n`;
            context += `Result: ${step.result.substring(0, 1000)}${step.result.length > 1000 ? '...' : ''}\n`;
        }

        const summaryTemplate = TemplateService.getSummaryTemplate(context);

        try {
            return await this.azureService.sendMessage(summaryTemplate, this.modelConfig);
        } catch (error) {
            return 'Summary generation failed. Please review the step results above.';
        }
    }

    private reportProgress(message: string): void {
        if (this.progressCallback) {
            this.progressCallback(message);
        }
    }

    // ============================================================================
    // File Operation Methods
    // ============================================================================
    private async getActiveFile(): Promise<string> {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            return 'No active editor found';
        }

        const document = editor.document;
        const relativePath = vscode.workspace.asRelativePath(document.uri);
        
        // Get file stats
        let fileStats = '';
        try {
            const stat = await vscode.workspace.fs.stat(document.uri);
            const sizeKB = (stat.size / 1024).toFixed(2);
            fileStats = `Size: ${sizeKB} KB\nModified: ${new Date(stat.mtime).toLocaleString()}`;
        } catch (error) {
            fileStats = 'Stats unavailable';
        }

        // Get selection info if any
        const selection = editor.selection;
        const selectionInfo = !selection.isEmpty 
            ? `\nSelected Lines: ${selection.start.line + 1}-${selection.end.line + 1}`
            : '';

        let output = `📄 Active File: ${relativePath}
            Language: ${document.languageId}
            Lines: ${document.lineCount}
            Range: ${fileStats}${selectionInfo}
            Content: ${document.getText()}`;

        return output;
    }

    /**
     * List files matching a pattern with enhanced metadata
     */
    private async listFiles(pattern: string = '**/*'): Promise<string> {
        const files = await vscode.workspace.findFiles(
            pattern,
            '**/node_modules/**'
        );

        if (files.length === 0) {
            return `❌ No files found matching pattern: "${pattern}"`;
        }

        // Group files by directory for better organization
        const filesByDir = new Map<string, string[]>();
        
        for (const file of files) {
            const relativePath = vscode.workspace.asRelativePath(file);
            const lastSlash = relativePath.lastIndexOf('/');
            const dir = lastSlash > 0 ? relativePath.substring(0, lastSlash) : '.';
            
            if (!filesByDir.has(dir)) {
                filesByDir.set(dir, []);
            }
            filesByDir.get(dir)!.push(relativePath);
        }

        // Sort directories and files
        const sortedDirs = Array.from(filesByDir.keys()).sort();
        
        let output = `📁 Found ${files.length} file(s) matching "${pattern}":\n\n`;
        output += `⚠️  IMPORTANT: Use these exact file paths for READ_FILE/MODIFY_FILE operations.\n\n`;

        for (const dir of sortedDirs) {
            const filesInDir = filesByDir.get(dir)!.sort();
            
            if (dir !== '.') {
                output += `📂 ${dir}/\n`;
            }
            
            for (const file of filesInDir) {
                const fileName = dir === '.' ? file : file.substring(dir.length + 1);
                output += `  📄 File: "${file}"\n`;
            }
        }

        return output;
    }

    /**
     * List contents of a directory (optionally recursive)
     */
    private async listDirectory(dirPath?: string, recursive: boolean = false): Promise<string> {
        if (!dirPath) {
            return 'Error: No directory path provided';
        }

        try {
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders) {
                return 'Error: No workspace folder open';
            }

            const baseUri = workspaceFolders[0].uri;
            const dirUri = vscode.Uri.joinPath(baseUri, dirPath);

            // Check if directory exists
            try {
                const stat = await vscode.workspace.fs.stat(dirUri);
                if (!(stat.type & vscode.FileType.Directory)) {
                    return `Error: "${dirPath}" is not a directory`;
                }
            } catch (error) {
                return `Error: Directory "${dirPath}" does not exist`;
            }

            if (recursive) {
                return await this.listDirectoryRecursive(dirUri, dirPath);
            } else {
                return await this.listDirectoryFlat(dirUri, dirPath);
            }
        } catch (error) {
            return `Error listing directory "${dirPath}": ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    /**
     * List directory contents (non-recursive)
     */
    private async listDirectoryFlat(dirUri: vscode.Uri, dirPath: string): Promise<string> {
        const entries = await vscode.workspace.fs.readDirectory(dirUri);
        
        if (entries.length === 0) {
            return `Directory "${dirPath}" is empty`;
        }

        // Sort: directories first, then files, both alphabetically
        entries.sort((a, b) => {
            if (a[1] === b[1]) {
                return a[0].localeCompare(b[0]);
            }
            return a[1] === vscode.FileType.Directory ? -1 : 1;
        });

        let output = `Contents of "${dirPath}":\n\n`;
        output += `⚠️  IMPORTANT: Use the FULL PATH shown below (including parent directory) for READ_FILE/MODIFY_FILE operations.\n\n`;
        
        for (const [name, type] of entries) {
            const isDirectory = type === vscode.FileType.Directory;
            const fullPath = `${dirPath}/${name}`;
            output += `${isDirectory ? '📁' : '📄'} File: "${fullPath}"${isDirectory ? '/' : ''}\n`;
        }

        return output;
    }

    /**
     * List directory contents recursively
     */
    private async listDirectoryRecursive(dirUri: vscode.Uri, dirPath: string, indent: string = '', maxDepth: number = 10, currentDepth: number = 0): Promise<string> {
        if (currentDepth >= maxDepth) {
            return `${indent}[Maximum depth reached]\n`;
        }

        const entries = await vscode.workspace.fs.readDirectory(dirUri);
        
        if (entries.length === 0) {
            return `${indent}[Empty directory]\n`;
        }

        // Sort: directories first, then files, both alphabetically
        entries.sort((a, b) => {
            if (a[1] === b[1]) {
                return a[0].localeCompare(b[0]);
            }
            return a[1] === vscode.FileType.Directory ? -1 : 1;
        });

        let output = '';
        
        // Add header with instruction only at the top level
        if (currentDepth === 0) {
            output += `⚠️  IMPORTANT: Use the FULL PATH shown below (e.g., "attention/mha.py") for READ_FILE/MODIFY_FILE operations.\n\n`;
        }
        
        for (let i = 0; i < entries.length; i++) {
            const [name, type] = entries[i];
            const isDirectory = type === vscode.FileType.Directory;
            const isLast = i === entries.length - 1;
            const prefix = isLast ? '└── ' : '├── ';
            const childIndent = indent + (isLast ? '    ' : '│   ');
            
            // Show full path from workspace root for files
            const fullPath = `${dirPath}/${name}`;
            output += `${indent}${prefix}${isDirectory ? '📁' : '📄'} ${name}${isDirectory ? '/' : ''} → File: "${fullPath}"\n`;

            // Recursively list subdirectories
            if (isDirectory) {
                const subDirUri = vscode.Uri.joinPath(dirUri, name);
                try {
                    output += await this.listDirectoryRecursive(
                        subDirUri, 
                        fullPath,
                        childIndent,
                        maxDepth,
                        currentDepth + 1
                    );
                } catch (error) {
                    output += `${childIndent}[Error reading directory: ${error instanceof Error ? error.message : 'Unknown error'}]\n`;
                }
            }
        }

        return output;
    }

    /**
     * Read a specific file with enhanced metadata and line range support
     * Now includes token counting and automatic batching for large files
     */
    private async readFile(filePath?: string, startLine?: number, endLine?: number, maxTokens?: number): Promise<string> {
        if (!filePath) {
            return '❌ Error: No file path provided';
        }

        try {
            // Try to resolve the file path relative to workspace
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders) {
                return '❌ Error: No workspace folder open';
            }

            const baseUri = workspaceFolders[0].uri;
            const fileUri = vscode.Uri.joinPath(baseUri, filePath);
            
            // Check if file exists first
            try {
                await vscode.workspace.fs.stat(fileUri);
            } catch {
                return `❌ Error: File "${filePath}" not found.\n\n💡 Tip: Use LIST_FILES or SEARCH_CODE to find the correct path.`;
            }

            const document = await vscode.workspace.openTextDocument(fileUri);
            
            // Get file stats
            let fileStats = '';
            try {
                const stat = await vscode.workspace.fs.stat(fileUri);
                const sizeKB = (stat.size / 1024).toFixed(2);
                const modified = new Date(stat.mtime).toLocaleString();
                fileStats = `Size: ${sizeKB} KB | Modified: ${modified}`;
            } catch {
                fileStats = 'Stats unavailable';
            }

            // Get full content
            let content = document.getText();
            const totalTokens = this.tokenService.countTokens(content);
            
            // Determine token limit
            const tokenLimit = maxTokens || Math.floor(this.tokenBudget.availableForContext * 0.7); // Use 70% of available budget
            
            // Handle line range if specified
            let rangeInfo = '';
            if (startLine !== undefined || endLine !== undefined) {
                const lines = content.split('\n');
                const start = Math.max(0, (startLine || 1) - 1);
                const end = Math.min(lines.length, endLine || lines.length);
                
                content = lines.slice(start, end).join('\n');
                rangeInfo = `\nShowing lines ${start + 1}-${end} of ${lines.length}`;
                
                // Recalculate tokens for the selected range
                const rangeTokens = this.tokenService.countTokens(content);
                
                let output = `📄 File: ${filePath}
Language: ${document.languageId}
Lines: ${document.lineCount}
${fileStats}${rangeInfo}
Tokens: ${this.tokenService.formatTokenCount(rangeTokens)}

Content:
\`\`\`${document.languageId}
${content}
\`\`\``;
                
                return output;
            }
            
            // Check if file needs to be read in batches
            if (totalTokens > tokenLimit) {
                return await this.readFileInBatches(document, filePath, fileStats, tokenLimit);
            }

            // File fits in budget, return as-is
            let output = `📄 File: ${filePath}
Language: ${document.languageId}
Lines: ${document.lineCount}
${fileStats}
Tokens: ${this.tokenService.formatTokenCount(totalTokens)} (fits in budget ✓)

Content:
\`\`\`${document.languageId}
${content}
\`\`\``;

            return output;
        } catch (error) {
            return `❌ Error reading file "${filePath}": ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    /**
     * Read a file in batches when it exceeds token limit
     */
    private async readFileInBatches(
        document: vscode.TextDocument,
        filePath: string,
        fileStats: string,
        maxTokensPerBatch: number
    ): Promise<string> {
        const content = document.getText();
        const totalTokens = this.tokenService.countTokens(content);
        
        // Get batch results
        const batches = await this.tokenService.readFileInBatches(
            content,
            filePath,
            maxTokensPerBatch
        );

        let output = `📄 File: ${filePath}
Language: ${document.languageId}
Lines: ${document.lineCount}
${fileStats}
Total Tokens: ${this.tokenService.formatTokenCount(totalTokens)}
⚠️  File exceeds token limit - reading in ${batches.length} batch(es)

`;

        // Add information about each batch
        for (let i = 0; i < batches.length; i++) {
            const batch = batches[i];
            output += `
📦 Batch ${i + 1}/${batches.length}
Lines: ${batch.startLine}-${batch.endLine} (of ${batch.totalLines})
Tokens: ${this.tokenService.formatTokenCount(batch.tokens)}
${batch.truncated ? '⚠️  Truncated to fit token limit' : '✓ Complete'}

Content:
\`\`\`${document.languageId}
${batch.content}
\`\`\`

---
`;
        }

        output += `\n💡 Tip: To read specific sections, use READ_FILE with startLine and endLine parameters.`;
        output += `\n💡 Example: { "filePath": "${filePath}", "startLine": 1, "endLine": 100 }`;

        return output;
    }

    /**
     * Read multiple files with token budget management
     * Automatically handles token limits and prioritizes important files
     */
    private async readMultipleFiles(
        filePaths: string[],
        prioritize?: 'first' | 'smallest' | 'largest'
    ): Promise<string> {
        if (!filePaths || filePaths.length === 0) {
            return '❌ Error: No file paths provided';
        }

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            return '❌ Error: No workspace folder open';
        }

        const baseUri = workspaceFolders[0].uri;
        const availableTokens = Math.floor(this.tokenBudget.availableForContext * 0.7); // Use 70% of budget
        let usedTokens = 0;
        
        interface FileInfo {
            path: string;
            document: vscode.TextDocument;
            tokens: number;
            size: number;
        }

        // First pass: gather file info
        const fileInfos: FileInfo[] = [];
        const errors: string[] = [];

        for (const filePath of filePaths) {
            try {
                const fileUri = vscode.Uri.joinPath(baseUri, filePath);
                await vscode.workspace.fs.stat(fileUri);
                const document = await vscode.workspace.openTextDocument(fileUri);
                const content = document.getText();
                const tokens = this.tokenService.countTokens(content);
                const stat = await vscode.workspace.fs.stat(fileUri);

                fileInfos.push({
                    path: filePath,
                    document,
                    tokens,
                    size: stat.size
                });
            } catch (error) {
                errors.push(`❌ "${filePath}": ${error instanceof Error ? error.message : 'Not found'}`);
            }
        }

        // Sort files based on priority strategy
        if (prioritize === 'smallest') {
            fileInfos.sort((a, b) => a.size - b.size);
        } else if (prioritize === 'largest') {
            fileInfos.sort((a, b) => b.size - a.size);
        }
        // 'first' or undefined: keep original order

        // Build output
        let output = `📚 Reading ${filePaths.length} file(s) with token budget management\n`;
        output += `📊 Available tokens: ${this.tokenService.formatTokenCount(availableTokens)}\n`;
        
        if (prioritize) {
            output += `🎯 Priority: ${prioritize}\n`;
        }
        
        output += `\n`;

        // Read files within budget
        const filesRead: string[] = [];
        const filesSkipped: string[] = [];

        for (const fileInfo of fileInfos) {
            if (usedTokens + fileInfo.tokens <= availableTokens) {
                // File fits in budget
                const content = fileInfo.document.getText();
                const sizeKB = (fileInfo.size / 1024).toFixed(2);
                
                output += `
📄 File: ${fileInfo.path}
Language: ${fileInfo.document.languageId}
Lines: ${fileInfo.document.lineCount}
Size: ${sizeKB} KB
Tokens: ${this.tokenService.formatTokenCount(fileInfo.tokens)}

Content:
${content}

---

`;
                usedTokens += fileInfo.tokens;
                filesRead.push(fileInfo.path);
            } else {
                // Check if we can read partial content
                const remainingTokens = availableTokens - usedTokens;
                
                if (remainingTokens > 500) {
                    // Read what we can
                    const content = fileInfo.document.getText();
                    const truncated = this.tokenService.truncateToTokenLimit(content, remainingTokens);
                    const sizeKB = (fileInfo.size / 1024).toFixed(2);
                    
                    output += `
📄 File: ${fileInfo.path} ⚠️  TRUNCATED
Language: ${fileInfo.document.languageId}
Lines: ${fileInfo.document.lineCount}
Size: ${sizeKB} KB
Original Tokens: ${this.tokenService.formatTokenCount(fileInfo.tokens)}
Showing: ${this.tokenService.formatTokenCount(truncated.tokens)} tokens

Content (partial):
${truncated.text}

... [Content truncated due to token limit] ...

---

`;
                    usedTokens += truncated.tokens;
                    filesRead.push(`${fileInfo.path} (truncated)`);
                } else {
                    // No room left
                    filesSkipped.push(fileInfo.path);
                }
            }
        }

        // Summary
        output += `\n📊 Summary:\n`;
        output += `✅ Files read: ${filesRead.length}\n`;
        if (filesRead.length > 0) {
            output += filesRead.map(f => `   - ${f}`).join('\n') + '\n';
        }
        
        if (filesSkipped.length > 0) {
            output += `\n⚠️  Files skipped (token limit exceeded): ${filesSkipped.length}\n`;
            output += filesSkipped.map(f => `   - ${f}`).join('\n') + '\n';
            output += `\n💡 Tip: Use READ_FILE individually for skipped files, or adjust priority strategy.\n`;
        }
        
        if (errors.length > 0) {
            output += `\n❌ Errors:\n`;
            output += errors.join('\n') + '\n';
        }

        output += `\n📈 Token usage: ${this.tokenService.formatTokenCount(usedTokens)} / ${this.tokenService.formatTokenCount(availableTokens)} (${((usedTokens / availableTokens) * 100).toFixed(1)}%)`;

        return output;
    }

    /**
     * Search for code in workspace with context and line numbers
     */
    private async searchCode(query?: string, showContext: boolean = true, contextLines: number = 2): Promise<string> {
        if (!query) {
            return '❌ Error: No search query provided';
        }

        const files = await vscode.workspace.findFiles(
            '**/*.{ts,js,tsx,jsx,json,md,html,css,scss,py,java,go,rust,cpp,c,h}',
            '**/node_modules/**'
        );

        interface SearchResult {
            file: string;
            matches: Array<{
                line: number;
                column: number;
                text: string;
                context?: string[];
            }>;
        }

        const results: SearchResult[] = [];

        for (const file of files) {
            try {
                const document = await vscode.workspace.openTextDocument(file);
                const lines = document.getText().split('\n');
                const regex = new RegExp(query, 'gi');
                const fileMatches: SearchResult['matches'] = [];

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    let match;
                    
                    while ((match = regex.exec(line)) !== null) {
                        const matchInfo: SearchResult['matches'][0] = {
                            line: i + 1,
                            column: match.index + 1,
                            text: line.trim()
                        };

                        // Add context lines if requested
                        if (showContext) {
                            const contextStart = Math.max(0, i - contextLines);
                            const contextEnd = Math.min(lines.length, i + contextLines + 1);
                            matchInfo.context = lines.slice(contextStart, contextEnd).map((l, idx) => {
                                const lineNum = contextStart + idx + 1;
                                const marker = lineNum === i + 1 ? '→' : ' ';
                                return `${marker} ${lineNum.toString().padStart(4)}: ${l}`;
                            });
                        }

                        fileMatches.push(matchInfo);
                    }
                }

                if (fileMatches.length > 0) {
                    results.push({
                        file: vscode.workspace.asRelativePath(file),
                        matches: fileMatches
                    });
                }
            } catch (error) {
                continue;
            }
        }

        if (results.length === 0) {
            return `❌ No matches found for: "${query}"\n\n💡 Tip: Try a different search term or check the file extensions.`;
        }

        // Sort by number of matches
        results.sort((a, b) => b.matches.length - a.matches.length);

        let output = `🔍 Found "${query}" in ${results.length} file(s):\n\n`;
        output += `⚠️  Use these exact file paths for READ_FILE operations.\n\n`;
        
        for (const result of results) {
            output += `📄 File: "${result.file}" (${result.matches.length} match${result.matches.length > 1 ? 'es' : ''})\n`;
            
            for (const match of result.matches) {
                output += `   Line ${match.line}, Col ${match.column}: ${match.text}\n`;
                
                if (showContext && match.context) {
                    output += match.context.map(line => `      ${line}`).join('\n') + '\n';
                }
            }
            output += '\n';
        }

        return output;
    }

    /**
     * Analyze data using AI
     */
    private async analyzeData(data: string): Promise<string> {
        const analysisPrompt = `Analyze the following data and provide insights:

        ${data}

        Provide a concise analysis covering:
        - What this data represents
        - Key patterns or notable aspects
        - Any issues or recommendations`;

        try {
            return await this.azureService.sendMessage(analysisPrompt, this.modelConfig);
        } catch (error) {
            return `Analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    /**
     * Create a new file with enhanced validation and directory creation
     */
    private async createFile(filePath?: string, content?: string): Promise<string> {
        if (!filePath) {
            return '❌ Error: No file path provided';
        }

        if (content === undefined) {
            content = '';
        }

        // Validate file path
        if (filePath.includes('..')) {
            return '❌ Error: File path cannot contain ".." for security reasons';
        }

        try {
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders) {
                return '❌ Error: No workspace folder open';
            }

            const baseUri = workspaceFolders[0].uri;
            const fileUri = vscode.Uri.joinPath(baseUri, filePath);

            // Check if file already exists
            try {
                await vscode.workspace.fs.stat(fileUri);
                return `❌ Error: File "${filePath}" already exists.\n\n💡 Use MODIFY_FILE action to update it.`;
            } catch {
                // File doesn't exist, which is what we want
            }

            // Create parent directories if needed
            const dirPath = filePath.substring(0, filePath.lastIndexOf('/'));
            if (dirPath) {
                const dirUri = vscode.Uri.joinPath(baseUri, dirPath);
                try {
                    await vscode.workspace.fs.createDirectory(dirUri);
                } catch {
                    // Directory might already exist, ignore
                }
            }

            // Write file content
            const encoder = new TextEncoder();
            const contentBytes = encoder.encode(content);
            
            await vscode.workspace.fs.writeFile(fileUri, contentBytes);

            // Open the file in editor
            const document = await vscode.workspace.openTextDocument(fileUri);
            await vscode.window.showTextDocument(document);

            // Get file stats
            const stat = await vscode.workspace.fs.stat(fileUri);
            const sizeKB = (stat.size / 1024).toFixed(2);

            // Format as changeset
            const changesetHeader = `📄 **Changeset: Created \`${filePath}\`**\n`;
            const changesetStats = `\`\`\`diff\n+ ${document.lineCount} lines added\n+ Size: ${sizeKB} KB\n+ Language: ${document.languageId}\n\`\`\`\n`;
            
            // Show content preview with diff-like formatting (first 20 lines)
            const lines = content.split('\n');
            const previewLines = lines.slice(0, Math.min(20, lines.length));
            const hasMore = lines.length > 20;
            
            let changesetContent = '\n**Content:**\n```diff\n';
            for (const line of previewLines) {
                changesetContent += `+ ${line}\n`;
            }
            if (hasMore) {
                changesetContent += `... (${lines.length - 20} more lines)\n`;
            }
            changesetContent += '```\n\n';
            
            return changesetHeader + changesetStats + changesetContent + '✅ File created and opened in editor.';
        } catch (error) {
            return `❌ Error creating file "${filePath}": ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    /**
     * Modify an existing file with backup and validation
     */
    private async modifyFile(filePath?: string, content?: string, createBackup: boolean = false): Promise<string> {
        if (!filePath) {
            return '❌ Error: No file path provided';
        }

        if (content === undefined) {
            return '❌ Error: No content provided';
        }

        // Validate file path
        if (filePath.includes('..')) {
            return '❌ Error: File path cannot contain ".." for security reasons';
        }

        try {
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders) {
                return '❌ Error: No workspace folder open';
            }

            const baseUri = workspaceFolders[0].uri;
            const fileUri = vscode.Uri.joinPath(baseUri, filePath);

            // Check if file exists
            let oldDocument;
            try {
                oldDocument = await vscode.workspace.openTextDocument(fileUri);
            } catch {
                return `❌ Error: File "${filePath}" does not exist.\n\n💡 Use CREATE_FILE action to create it.`;
            }

            const oldLineCount = oldDocument.lineCount;
            const oldContent = oldDocument.getText();

            // Create backup if requested
            if (createBackup) {
                const backupPath = `${filePath}.backup`;
                const backupUri = vscode.Uri.joinPath(baseUri, backupPath);
                const encoder = new TextEncoder();
                await vscode.workspace.fs.writeFile(backupUri, encoder.encode(oldContent));
            }

            // Write new content
            const encoder = new TextEncoder();
            const contentBytes = encoder.encode(content);
            
            await vscode.workspace.fs.writeFile(fileUri, contentBytes);

            // Open the file in editor to show changes
            const document = await vscode.workspace.openTextDocument(fileUri);
            await vscode.window.showTextDocument(document);

            // Get new file stats
            const stat = await vscode.workspace.fs.stat(fileUri);
            const sizeKB = (stat.size / 1024).toFixed(2);

            const linesDiff = document.lineCount - oldLineCount;
            const diffSign = linesDiff > 0 ? '+' : '';

            // Generate a more detailed changeset diff
            const oldLines = oldContent.split('\n');
            const newLines = content.split('\n');
            
            // Format as changeset
            const changesetHeader = `📄 **Changeset: Modified \`${filePath}\`**\n`;
            const changesetStats = `\`\`\`diff\n~ ${oldLineCount} lines → ${document.lineCount} lines (${diffSign}${linesDiff})\n~ Size: ${sizeKB} KB\n~ Language: ${document.languageId}\n${createBackup ? '~ Backup: ' + filePath + '.backup' : ''}\n\`\`\`\n`;
            
            // Show a unified diff preview
            let changesetDiff = '\n**Changes:**\n```diff\n';
            
            // Simple line-by-line comparison (showing first 30 lines of diff)
            const maxDiffLines = 30;
            let diffLineCount = 0;
            const maxLines = Math.max(oldLines.length, newLines.length);
            
            for (let i = 0; i < maxLines && diffLineCount < maxDiffLines; i++) {
                const oldLine = oldLines[i] || '';
                const newLine = newLines[i] || '';
                
                if (oldLine !== newLine) {
                    if (i < oldLines.length) {
                        changesetDiff += `- ${oldLine}\n`;
                        diffLineCount++;
                    }
                    if (i < newLines.length) {
                        changesetDiff += `+ ${newLine}\n`;
                        diffLineCount++;
                    }
                } else if (diffLineCount > 0 && diffLineCount < maxDiffLines - 2) {
                    // Show context line only if we're already showing changes
                    changesetDiff += `  ${oldLine}\n`;
                    diffLineCount++;
                }
            }
            
            if (maxLines > maxDiffLines) {
                const remainingLines = maxLines - maxDiffLines;
                changesetDiff += `... (${remainingLines} more lines not shown)\n`;
            }
            
            changesetDiff += '```\n\n';
            
            return changesetHeader + changesetStats + changesetDiff + '✅ File modified and opened in editor.';
        } catch (error) {
            return `❌ Error modifying file "${filePath}": ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    /**
     * Execute a VSCode command
     */
    private async executeCommand(commandId?: string, args?: any): Promise<string> {
        if (!commandId) {
            return 'Error: No command ID provided';
        }

        try {
            if (args !== undefined) {
                await vscode.commands.executeCommand(commandId, args);
            } else {
                await vscode.commands.executeCommand(commandId);
            }
            
            return `Successfully executed command: ${commandId}`;
        } catch (error) {
            return `Error executing command "${commandId}": ${error instanceof Error ? error.message : 'Unknown error'}`;
        }
    }

    /**
     * Format execution log
     */
    private formatExecutionLog(): string {
        let report = '# Agent Execution Report\n\n';

        for (const step of this.contextManager.getExecutionHistory()) {
            report += `## Step ${step.stepNumber}: ${step.description}\n\n`;
            report += `**Action:** ${step.action}\n`;
            report += `**Status:** ${step.success ? '✅ Success' : '❌ Failed'}\n\n`;
            report += `**Result:**\n\`\`\`\n${step.result.substring(0, 500)}${step.result.length > 500 ? '...' : ''}\n\`\`\`\n\n`;
        }

        return report;
    }

    /**
     * Clear conversation history
     */
    public clearHistory(): void {
        this.azureService.clearHistory();
        this.contextManager.clear();
    }

    /**
     * Calculate tokens used by conversation history
     */
    private calculateConversationTokens(): number {
        const history = this.azureService.getHistory();
        if (history.length === 0) {
            return 0;
        }

        let totalTokens = 0;
        for (const message of history) {
            // Count tokens in message content
            totalTokens += this.tokenService.countTokens(message.content);
            // Add overhead for message formatting (~4 tokens per message)
            totalTokens += 4;
        }

        return totalTokens;
    }

    /**
     * Get provider capabilities
     */
    static getSupportedProviders(): string[] {
        return ['azure'];
    }

    /**
     * Check if a provider is supported
     */
    static isProviderSupported(provider: string): boolean {
        return this.getSupportedProviders().includes(provider);
    }

    /**
     * Dispose of resources
     */
    public dispose(): void {
        this.tokenService.dispose();
        this.clearHistory();
    }
}
