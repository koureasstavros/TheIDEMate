import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';
import { TemplateService } from './services/templateService';

export function activate(context: vscode.ExtensionContext) {
    console.log('IDE-Mate extension is now active');

    // Initialize template loader
    TemplateService.initialize(context.extensionPath);

    // Create the chat view provider
    const chatViewProvider = new ChatViewProvider(context.extensionUri);

    // Register the webview view provider
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            'the-ide-mate.chatView',
            chatViewProvider,
            {
                webviewOptions: {
                    retainContextWhenHidden: true
                }
            }
        )
    );

    // Register the provider for disposal
    context.subscriptions.push(chatViewProvider);

    // Register command to open chat
    let openChatCommand = vscode.commands.registerCommand('the-ide-mate.openChat', async () => {
        // Ensure the auxiliary bar (right sidebar) is visible
        await vscode.commands.executeCommand('workbench.view.extension.the-ide-mate-sidebar');
        // Focus the chat view
        await vscode.commands.executeCommand('the-ide-mate.chatView.focus');
    });

    context.subscriptions.push(openChatCommand);
}

export function deactivate() {
    console.log('IDE-Mate extension is now deactivated');
}
