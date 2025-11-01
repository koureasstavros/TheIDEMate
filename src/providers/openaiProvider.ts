import { ModelConfig } from '../services/modelService';

/**
 * OpenAI Provider - Direct OpenAI API integration
 * To be implemented for OpenAI provider support
 */
export class OpenAIProvider {
    private apiKey: string;
    private conversationHistory: any[] = [];

    constructor(apiKey: string) {
        this.apiKey = apiKey;
    }

    public async sendMessage(userMessage: string, modelConfig: ModelConfig): Promise<string> {
        // TODO: Implement OpenAI API integration
        throw new Error('OpenAI provider not yet implemented');
    }

    public clearHistory(): void {
        this.conversationHistory = [];
    }
}
