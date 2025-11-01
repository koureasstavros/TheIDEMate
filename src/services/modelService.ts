import * as vscode from 'vscode';

export interface ModelConfig {
    name: string;
    provider: string;
    url: string;
    key: string;
    inputTokenLimit: number;
    outputTokenLimit: number;
    deploymentName?: string;      // Optional: deployment name for Azure (used for both API types)
    apiVersion?: string;          // Optional: API version (e.g., "2024-10-21" or "2025-04-01-preview")
    deploymentType?: 'completions' | 'responses';  // Optional: API type - 'completions' for Chat Completions, 'responses' for Responses API
    streamingTimeout?: number;    // Optional: timeout in seconds for streaming API calls
    nonStreamingTimeout?: number; // Optional: timeout in seconds for non-streaming API calls
}

export class ModelService {
    public getModels(): ModelConfig[] {
        const config = vscode.workspace.getConfiguration('the-ide-mate');
        const models = config.get<ModelConfig[]>('models', []);
        return models;
    }

    public getModelByName(name: string): ModelConfig | undefined {
        const models = this.getModels();
        return models.find(model => model.name === name);
    }
}
