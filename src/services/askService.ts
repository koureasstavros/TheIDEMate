import * as vscode from 'vscode';
import { ModelConfig } from './modelService';
import { AzureProvider } from '../providers/azureProvider';

// ============================================================================
// Core Interfaces
// ============================================================================

interface StreamingCallbacks {
    onChunk?: (chunk: string) => void;
    onEnd?: () => void;
    onError?: (error: string) => void;
}

interface ChatOptions {
    mode: 'chat' | 'agent';
    contextFiles?: string[];
    cancellationToken?: vscode.CancellationToken;
}

interface ContextFile {
    path: string;
    content: string;
    languageId: string;
    lineCount: number;
    error?: string;
}

// ============================================================================
// Context Manager
// ============================================================================

class ChatContextManager {
    /**
     * Enhance a message with context files
     */
    async enhanceMessageWithContext(message: string, contextFiles: string[]): Promise<string> {
        if (!contextFiles || contextFiles.length === 0) {
            return message;
        }

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            return message;
        }

        const baseUri = workspaceFolders[0].uri;
        const contextData = await this.loadContextFiles(baseUri, contextFiles);
        
        return this.formatMessageWithContext(message, contextData);
    }

    /**
     * Load context files from the workspace
     */
    private async loadContextFiles(baseUri: vscode.Uri, contextFiles: string[]): Promise<ContextFile[]> {
        const contextData: ContextFile[] = [];

        for (const filePath of contextFiles) {
            try {
                const fileUri = vscode.Uri.joinPath(baseUri, filePath);
                const document = await vscode.workspace.openTextDocument(fileUri);
                const content = document.getText();
                
                contextData.push({
                    path: filePath,
                    content: content,
                    languageId: document.languageId,
                    lineCount: document.lineCount
                });
            } catch (error) {
                contextData.push({
                    path: filePath,
                    content: '',
                    languageId: 'unknown',
                    lineCount: 0,
                    error: error instanceof Error ? error.message : 'Unable to read file'
                });
            }
        }

        return contextData;
    }

    /**
     * Format message with context data
     */
    private formatMessageWithContext(message: string, contextData: ContextFile[]): string {
        let contextContent = '\n\n=== CONTEXT FILES ===\n\n';
        
        for (const file of contextData) {
            contextContent += `File: ${file.path}\n`;
            contextContent += `Language: ${file.languageId}\n`;
            contextContent += `Lines: ${file.lineCount}\n`;
            
            if (file.error) {
                contextContent += `Error: ${file.error}\n\n`;
            } else {
                contextContent += '```\n';
                contextContent += file.content;
                contextContent += '\n```\n\n';
            }
        }

        contextContent += '=== END CONTEXT FILES ===\n\n';
        contextContent += 'User Question:\n';
        
        return contextContent + message;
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
// Main Ask Service
// ============================================================================

export class AskService {
    private contextManager: ChatContextManager;
    private cancellationTokenSource?: vscode.CancellationToken;

    constructor() {
        this.contextManager = new ChatContextManager();
    }

    /**
     * Execute a chat request with streaming support
     */
    async execute(
        message: string, 
        selectedModel: ModelConfig, 
        options: ChatOptions,
        callbacks: StreamingCallbacks
    ): Promise<void> {
        try {
            // Create provider service
            const provider = ProviderFactory.createProvider(selectedModel);
            if (!provider) {
                callbacks.onError?.('Provider not supported yet');
                return;
            }

            // Store cancellation token for potential cancellation
            this.cancellationTokenSource = options.cancellationToken;

            // Enhance message with context if provided
            let enhancedMessage = message;
            if (options.contextFiles && options.contextFiles.length > 0) {
                enhancedMessage = await this.contextManager.enhanceMessageWithContext(message, options.contextFiles);
            }

            // Execute based on mode
            if (options.mode === 'chat') {
                await this.executeChatMode(enhancedMessage, provider, selectedModel, callbacks);
            } else {
                // Agent mode should be handled by AgentService, but we can provide a fallback
                callbacks.onError?.('Agent mode should be handled by AgentService');
            }

        } catch (error) {
            if (error instanceof vscode.CancellationError) {
                callbacks.onError?.('Request cancelled');
            } else {
                const errorMessage = error instanceof Error ? error.message : 'An error occurred';
                callbacks.onError?.(errorMessage);
            }
        }
    }

    /**
     * Execute chat mode with streaming
     */
    private async executeChatMode(
        message: string,
        provider: AzureProvider,
        modelConfig: ModelConfig,
        callbacks: StreamingCallbacks
    ): Promise<void> {
        await provider.sendMessageStream(
            message,
            modelConfig,
            (chunk: string) => {
                if (!this.cancellationTokenSource?.isCancellationRequested) {
                    callbacks.onChunk?.(chunk);
                }
            },
            () => {
                if (!this.cancellationTokenSource?.isCancellationRequested) {
                    callbacks.onEnd?.();
                }
            }
        );
    }

    /**
     * Cancel current request
     */
    cancel(): void {
        // The actual cancellation is handled by the cancellation token
        // This method is here for potential future cancellation logic
    }

    /**
     * Clear any cached data or history
     */
    clear(): void {
        // Future: Clear any cached data if needed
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
    dispose(): void {
        this.clear();
    }
}