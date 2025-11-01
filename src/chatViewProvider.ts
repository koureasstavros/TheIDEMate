import * as vscode from 'vscode';
import * as fs from 'fs';
import { ModelService } from './services/modelService';
import { AskService } from './services/askService';
import { AgentService } from './services/agentService';

export class ChatViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'the-ide-mate.chatView';
    private _view?: vscode.WebviewView;
    private modelService: ModelService;
    private currentCancellationTokenSource?: vscode.CancellationTokenSource;
    private currentFocusedFile?: string;
    private activeEditorChangeListener?: vscode.Disposable;

    constructor(private readonly _extensionUri: vscode.Uri) {
        this.modelService = new ModelService();
        
        // Listen to active editor changes
        this.activeEditorChangeListener = vscode.window.onDidChangeActiveTextEditor((editor) => {
            this.handleEditorChange(editor);
        });
        
        // Set initial focused file if there's an active editor
        if (vscode.window.activeTextEditor) {
            this.handleEditorChange(vscode.window.activeTextEditor);
        }
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken
    ) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                this._extensionUri,
                vscode.Uri.joinPath(this._extensionUri, 'src', 'webview')
            ]
        };

        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

        // Send initial configuration including defaults
        this.sendInitialConfig();

        // Handle messages from the webview
        webviewView.webview.onDidReceiveMessage(async (data) => {
            switch (data.type) {
                case 'sendMessage':
                    await this.handleSendMessage(data.message, data.selectedModel, data.mode || 'chat', data.contextFiles);
                    break;
                case 'getModels':
                    this.sendModelsToWebview();
                    break;
                case 'stopChat':
                    this.handleStopChat();
                    break;
                case 'clearChat':
                    this.handleClearChat();
                    break;
                case 'pickFiles':
                    await this.handlePickFiles();
                    break;
                case 'pickFolder':
                    await this.handlePickFolder();
                    break;
                case 'addFocusedFile':
                    await this.handleAddFocusedFile();
                    break;
                case 'addOpenFiles':
                    await this.handleAddOpenFiles();
                    break;
                case 'removeContext':
                    // Context is managed in webview, just acknowledge
                    break;
            }
        });

        // Note: Initial models are already sent via sendInitialConfig(), no need to send them again
    }

    private async handleSendMessage(message: string, selectedModel: any, mode: string = 'chat', contextFiles?: string[]) {
        if (!this._view) {
            return;
        }

        try {
            // Cancel any existing request
            if (this.currentCancellationTokenSource) {
                this.currentCancellationTokenSource.cancel();
            }

            // Create new cancellation token
            this.currentCancellationTokenSource = new vscode.CancellationTokenSource();
            const token = this.currentCancellationTokenSource.token;

            // Show loading state
            this._view.webview.postMessage({
                type: 'loading',
                value: true
            });

            // Initialize streaming message
            this._view.webview.postMessage({
                type: 'streamStart'
            });

            if (mode === 'agent') {
                // Agent mode: use AgentService for iterative problem solving with streaming
                await this.handleAgentModeStreaming(message, selectedModel, contextFiles, token);
            } else {
                // Chat mode: use AskService for simple chat with streaming
                await this.handleChatModeStreaming(message, selectedModel, contextFiles, token);
            }

        } catch (error) {
            if (error instanceof vscode.CancellationError) {
                this._view.webview.postMessage({
                    type: 'info',
                    message: 'Request cancelled'
                });
            } else {
                this._view.webview.postMessage({
                    type: 'error',
                    message: error instanceof Error ? error.message : 'An error occurred'
                });
            }
        } finally {
            this._view.webview.postMessage({
                type: 'loading',
                value: false
            });
            this.currentCancellationTokenSource?.dispose();
            this.currentCancellationTokenSource = undefined;
        }
    }



    private async handleChatModeStreaming(
        userMessage: string,
        selectedModel: any,
        contextFiles?: string[],
        cancellationToken?: vscode.CancellationToken
    ): Promise<void> {
        // Create ask service for chat mode
        const askService = new AskService();

        try {
            // Execute chat with streaming capabilities
            await askService.execute(
                userMessage,
                selectedModel,
                {
                    mode: 'chat',
                    contextFiles: contextFiles,
                    cancellationToken: cancellationToken
                },
                {
                    onChunk: (chunk: string) => {
                        if (!cancellationToken?.isCancellationRequested) {
                            this._view?.webview.postMessage({
                                type: 'streamChunk',
                                chunk: chunk
                            });
                        }
                    },
                    onEnd: () => {
                        if (!cancellationToken?.isCancellationRequested) {
                            this._view?.webview.postMessage({
                                type: 'streamEnd'
                            });
                        }
                    },
                    onError: (error: string) => {
                        this._view?.webview.postMessage({
                            type: 'streamChunk',
                            chunk: error
                        });
                        this._view?.webview.postMessage({
                            type: 'streamEnd'
                        });
                    }
                }
            );
        } catch (error) {
            if (error instanceof vscode.CancellationError) {
                throw error;
            }
            
            const errorMsg = `Chat execution failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
            this._view?.webview.postMessage({
                type: 'streamChunk',
                chunk: errorMsg
            });
            this._view?.webview.postMessage({
                type: 'streamEnd'
            });
        } finally {
            askService.dispose();
        }
    }

    private async handleAgentModeStreaming(
        userMessage: string, 
        selectedModel: any,
        contextFiles?: string[],
        cancellationToken?: vscode.CancellationToken
    ): Promise<void> {
        // Add context files to the message if provided
        let enhancedMessage = userMessage;
        if (contextFiles && contextFiles.length > 0) {
            enhancedMessage = await this.enhanceMessageWithContext(userMessage, contextFiles);
        }

        // Create streaming progress callback
        const progressCallback = (message: string) => {
            if (!cancellationToken?.isCancellationRequested) {
                this._view?.webview.postMessage({
                    type: 'streamChunk',
                    chunk: message + '\n\n'
                });
            }
        };

        // Create agent service with streaming progress callback
        const agentService = new AgentService(selectedModel, progressCallback);

        try {
            // Execute agent with streaming capabilities
            await agentService.execute(enhancedMessage);
            
            // Signal stream end
            if (!cancellationToken?.isCancellationRequested) {
                this._view?.webview.postMessage({
                    type: 'streamEnd'
                });
            }
        } catch (error) {
            if (error instanceof vscode.CancellationError) {
                throw error;
            }
            
            const errorMsg = `Agent execution failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
            this._view?.webview.postMessage({
                type: 'streamChunk',
                chunk: errorMsg
            });
            this._view?.webview.postMessage({
                type: 'streamEnd'
            });
        }
    }

    private sendModelsToWebview() {
        if (!this._view) {
            return;
        }

        const models = this.modelService.getModels();
        this._view.webview.postMessage({
            type: 'models',
            models: models
        });
    }

    private handleStopChat() {
        if (this.currentCancellationTokenSource) {
            this.currentCancellationTokenSource.cancel();
            this.currentCancellationTokenSource.dispose();
            this.currentCancellationTokenSource = undefined;
            
            // Notify webview that the request was stopped
            this._view?.webview.postMessage({
                type: 'chatStopped'
            });
        }
    }

    private handleClearChat() {
        // Notify webview to clear the chat
        this._view?.webview.postMessage({
            type: 'clearChat'
        });
    }

    private async handlePickFiles() {
        const files = await vscode.window.showOpenDialog({
            canSelectMany: true,
            canSelectFiles: true,
            canSelectFolders: false,
            openLabel: 'Add to Context',
            title: 'Select Files to Add as Context'
        });

        if (files && files.length > 0) {
            const relativePaths = files.map(file => 
                vscode.workspace.asRelativePath(file)
            );
            
            this._view?.webview.postMessage({
                type: 'filesSelected',
                files: relativePaths,
                source: 'user'
            });
        }
    }

    private async handlePickFolder() {
        const folders = await vscode.window.showOpenDialog({
            canSelectMany: false,
            canSelectFiles: false,
            canSelectFolders: true,
            openLabel: 'Add to Context',
            title: 'Select Folder to Add as Context'
        });

        if (folders && folders.length > 0) {
            const folderUri = folders[0];
            const relativePath = vscode.workspace.asRelativePath(folderUri);
            
            // Get all files in the folder (recursively)
            const pattern = new vscode.RelativePattern(folderUri, '**/*');
            const files = await vscode.workspace.findFiles(
                pattern,
                '**/node_modules/**'
            );

            const relativePaths = files.map(file => 
                vscode.workspace.asRelativePath(file)
            );
            
            this._view?.webview.postMessage({
                type: 'folderSelected',
                folder: relativePath,
                files: relativePaths,
                source: 'user'
            });
        }
    }

    private async handleAddFocusedFile() {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            const relativePath = vscode.workspace.asRelativePath(editor.document.uri);
            
            this._view?.webview.postMessage({
                type: 'filesSelected',
                files: [relativePath],
                source: 'user'
            });
        } else {
            vscode.window.showWarningMessage('No file is currently focused');
        }
    }

    private async handleAddOpenFiles() {
        // Get all open files from tab groups (this gets actual open tabs)
        const openFiles: string[] = [];
        
        // Iterate through all tab groups and their tabs
        for (const tabGroup of vscode.window.tabGroups.all) {
            for (const tab of tabGroup.tabs) {
                const tabInput = tab.input;
                // Check if it's a text document tab
                if (tabInput && typeof tabInput === 'object' && 'uri' in tabInput) {
                    const uri = (tabInput as any).uri as vscode.Uri;
                    if (uri && uri.scheme === 'file') {
                        const relativePath = vscode.workspace.asRelativePath(uri);
                        if (!openFiles.includes(relativePath)) {
                            openFiles.push(relativePath);
                        }
                    }
                }
            }
        }

        console.log('IDE-Mate: Adding all open files from tabs:', openFiles);

        if (openFiles.length > 0) {
            this._view?.webview.postMessage({
                type: 'filesSelected',
                files: openFiles,
                source: 'user'
            });
            vscode.window.showInformationMessage(`Added ${openFiles.length} open file(s) to context`);
        } else {
            vscode.window.showWarningMessage('No files are currently open');
        }
    }

    private handleEditorChange(editor: vscode.TextEditor | undefined) {
        if (!editor || editor.document.uri.scheme !== 'file') {
            this.currentFocusedFile = undefined;
            this._view?.webview.postMessage({
                type: 'focusedFileChanged',
                file: null
            });
            return;
        }

        const relativePath = vscode.workspace.asRelativePath(editor.document.uri);
        if (this.currentFocusedFile !== relativePath) {
            this.currentFocusedFile = relativePath;
            
            this._view?.webview.postMessage({
                type: 'focusedFileChanged',
                file: relativePath
            });
        }
    }

    public dispose() {
        this.activeEditorChangeListener?.dispose();
    }

    private async enhanceMessageWithContext(message: string, contextFiles: string[]): Promise<string> {
        // This method is still used by the agent mode for context enhancement
        // We could refactor this to use AskService's context manager in the future
        if (!contextFiles || contextFiles.length === 0) {
            return message;
        }

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            return message;
        }

        const baseUri = workspaceFolders[0].uri;
        let contextContent = '\n\n=== CONTEXT FILES ===\n\n';
        
        for (const filePath of contextFiles) {
            try {
                const fileUri = vscode.Uri.joinPath(baseUri, filePath);
                const document = await vscode.workspace.openTextDocument(fileUri);
                const content = document.getText();
                
                contextContent += `File: ${filePath}\n`;
                contextContent += `Language: ${document.languageId}\n`;
                contextContent += `Lines: ${document.lineCount}\n`;
                contextContent += '```\n';
                contextContent += content;
                contextContent += '\n```\n\n';
            } catch (error) {
                contextContent += `File: ${filePath}\n`;
                contextContent += `Error: Unable to read file\n\n`;
            }
        }

        contextContent += '=== END CONTEXT FILES ===\n\n';
        contextContent += 'User Question:\n';
        
        return contextContent + message;
    }

    private sendInitialConfig() {
        if (!this._view) {
            return;
        }

        // Get settings for defaults
        const config = vscode.workspace.getConfiguration('the-ide-mate');
        const settings = config.get<any>('settings', {
            defaultMode: 'chat',
            defaultModel: ''
        });

        const models = this.modelService.getModels();
        
        // Extract default values, handling both nested and flat structures
        const defaultMode = settings?.defaultMode || 'chat';
        const defaultModel = settings?.defaultModel || '';
        
        // Debug logging
        console.log('IDE-Mate: Loading initial config');
        console.log('IDE-Mate: Settings object:', settings);
        console.log('IDE-Mate: Default mode:', defaultMode);
        console.log('IDE-Mate: Default model:', defaultModel);
        console.log('IDE-Mate: Available models:', models.map(m => m.name));
        
        this._view.webview.postMessage({
            type: 'initialConfig',
            config: {
                defaultMode: defaultMode,
                defaultModel: defaultModel,
                models: models
            }
        });
    }

    private _getHtmlForWebview(webview: vscode.Webview) {
        // Use fixed responsive breakpoints for optimal layout
        const responsiveBreakpoint = 300;
        const minChatHeight = 400;

        // Read HTML template
        const htmlPath = vscode.Uri.joinPath(this._extensionUri, 'src', 'webview', 'chatView.html');
        let htmlTemplate = fs.readFileSync(htmlPath.fsPath, 'utf8');

        // Get URIs for CSS and JS files
        const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'src', 'webview', 'chatView.css'));
        const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'src', 'webview', 'chatView.js'));

        // Replace placeholders with actual values
        htmlTemplate = htmlTemplate
            .replace(/\{\{cssUri\}\}/g, cssUri.toString())
            .replace(/\{\{jsUri\}\}/g, jsUri.toString())
            .replace(/\{\{responsiveBreakpoint\}\}/g, responsiveBreakpoint.toString())
            .replace(/\{\{minChatHeight\}\}/g, minChatHeight.toString());

        return htmlTemplate;
    }
}
