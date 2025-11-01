import { ModelConfig } from '../services/modelService';

/**
 * Anthropic Provider - Claude API integration
 * To be implemented for Anthropic provider support
 */
export class AnthropicProvider {
    private apiKey: string;
    private conversationHistory: any[] = [];

    constructor(apiKey: string) {
        this.apiKey = apiKey;
    }

    public async sendMessage(userMessage: string, modelConfig: ModelConfig): Promise<string> {
        // TODO: Implement Anthropic API integration
        throw new Error('Anthropic provider not yet implemented');
    }

    public clearHistory(): void {
        this.conversationHistory = [];
    }
}
