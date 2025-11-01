import axios from 'axios';
import { ModelConfig } from '../services/modelService';

interface AzureMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

interface AzureRequestBody {
    messages: AzureMessage[];
    // eslint-disable-next-line @typescript-eslint/naming-convention
    max_tokens?: number;
    temperature?: number;
    // eslint-disable-next-line @typescript-eslint/naming-convention
    top_p?: number;
    // eslint-disable-next-line @typescript-eslint/naming-convention
    frequency_penalty?: number;
    // eslint-disable-next-line @typescript-eslint/naming-convention
    presence_penalty?: number;
    stop?: string[];
}

interface AzureResponse {
    id: string;
    object: string;
    created: number;
    model: string;
    choices: Array<{
        index: number;
        message: {
            role: string;
            content: string;
        };
        // eslint-disable-next-line @typescript-eslint/naming-convention
        finish_reason: string;
    }>;
    usage: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        prompt_tokens: number;
        // eslint-disable-next-line @typescript-eslint/naming-convention
        completion_tokens: number;
        // eslint-disable-next-line @typescript-eslint/naming-convention
        total_tokens: number;
    };
}

export class AzureProvider {
    private endpoint: string;
    private apiKey: string;
    private conversationHistory: AzureMessage[] = [];
    private maxHistoryItems: number;
    private temperature: number;
    private isResponsesAPI: boolean;
    private previousResponseId?: string;
    private deploymentName?: string;
    private streamingTimeoutMs: number;
    private nonStreamingTimeoutMs: number;

    constructor(
        endpoint: string, 
        apiKey: string, 
        maxHistoryItems: number = 50, 
        temperature: number = 1.0, 
        deploymentName?: string, 
        apiVersion?: string, 
        deploymentType?: 'completions' | 'responses',
        streamingTimeout?: number,
        nonStreamingTimeout?: number
    ) {
        // Remove trailing slash from base endpoint
        const baseEndpoint = endpoint.replace(/\/$/, '');
        
        // Detect API type: use deploymentType if provided, otherwise detect from URL
        if (deploymentType) {
            this.isResponsesAPI = deploymentType === 'responses';
        } else {
            // Fallback to URL-based detection if deploymentType not provided
            this.isResponsesAPI = baseEndpoint.includes('/openai/responses');
        }
        
        // Build the full endpoint URL based on API type and provided parameters
        if (this.isResponsesAPI) {
            // Responses API: base_url/openai/responses?api-version=xxx
            this.endpoint = this.buildResponsesAPIEndpoint(baseEndpoint, apiVersion);
            this.deploymentName = deploymentName; // Store for use as model name in requests
            console.log('🔷 Using Azure AI Foundry Models API (Responses API)');
        } else {
            // Chat Completions API: base_url/openai/deployments/{deployment}/chat/completions?api-version=xxx
            this.endpoint = this.buildChatCompletionsEndpoint(baseEndpoint, deploymentName, apiVersion);
            console.log('🔷 Using traditional Azure OpenAI API (Chat Completions)');
        }
        
        this.apiKey = apiKey;
        this.maxHistoryItems = maxHistoryItems;
        this.temperature = temperature;
        
        // Set timeouts (convert seconds to milliseconds)
        // Use model-specific timeout if provided, otherwise use defaults (120s for streaming, 60s for non-streaming)
        this.streamingTimeoutMs = (streamingTimeout || 120) * 1000;
        this.nonStreamingTimeoutMs = (nonStreamingTimeout || 60) * 1000;
        
        console.log(`⏱️ Timeouts configured - Streaming: ${this.streamingTimeoutMs}ms, Non-streaming: ${this.nonStreamingTimeoutMs}ms`);
        console.log('📍 Endpoint URL:', this.endpoint);
    }

    /**
     * Builds the full endpoint URL for Responses API
     */
    private buildResponsesAPIEndpoint(baseUrl: string, apiVersion?: string): string {
        // Remove any existing query parameters
        const cleanBaseUrl = baseUrl.split('?')[0];
        
        // Use provided API version or default
        const version = apiVersion || '2025-04-01-preview';
        
        // Ensure the base URL ends with /openai/responses
        let endpoint = cleanBaseUrl;
        if (!endpoint.endsWith('/openai/responses')) {
            // Remove any existing /openai/* path
            endpoint = endpoint.replace(/\/openai.*$/, '');
            endpoint = `${endpoint}/openai/responses`;
        }
        
        return `${endpoint}?api-version=${version}`;
    }

    /**
     * Builds the full endpoint URL for Chat Completions API
     */
    private buildChatCompletionsEndpoint(baseUrl: string, deploymentName?: string, apiVersion?: string): string {
        // Remove any existing query parameters and paths
        const cleanBaseUrl = baseUrl.split('?')[0].replace(/\/openai.*$/, '');
        
        // Deployment name is required for Chat Completions API
        if (!deploymentName) {
            throw new Error(
                'Deployment name is required for Azure OpenAI Chat Completions API.\n\n' +
                'Please add "deploymentName" to your model configuration in settings.\n' +
                'Example: "deploymentName": "gpt-4"'
            );
        }
        
        // Use provided API version or default
        const version = apiVersion || '2024-10-21';
        
        return `${cleanBaseUrl}/openai/deployments/${deploymentName}/chat/completions?api-version=${version}`;
    }

    public async sendMessageStream(
        userMessage: string, 
        modelConfig: ModelConfig,
        onChunk: (chunk: string) => void,
        onComplete?: () => void
    ): Promise<string> {
        try {
            if (this.isResponsesAPI) {
                return await this.sendMessageStreamResponsesAPI(userMessage, modelConfig, onChunk, onComplete);
            } else {
                return await this.sendMessageStreamChatCompletions(userMessage, modelConfig, onChunk, onComplete);
            }
        } catch (error) {
            console.error('Azure API Streaming Error:', error);
            
            if (axios.isAxiosError(error)) {
                if (error.response) {
                    const errorMessage = error.response.data?.error?.message || error.response.statusText;
                    throw new Error(`Azure API Error (${error.response.status}): ${errorMessage}`);
                } else if (error.request) {
                    throw new Error('No response from Azure API. Please check your network connection and endpoint URL.');
                } else {
                    throw new Error(`Request setup error: ${error.message}`);
                }
            }
            
            throw new Error(`Failed to communicate with Azure: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Streaming with Azure AI Foundry Models API (Responses API)
     */
    private async sendMessageStreamResponsesAPI(
        userMessage: string,
        modelConfig: ModelConfig,
        onChunk: (chunk: string) => void,
        onComplete?: () => void
    ): Promise<string> {
        // Add user message to history
        this.conversationHistory.push({
            role: 'user',
            content: userMessage
        });

        // Convert conversation history to input format for Responses API
        const input = this.conversationHistory.map(msg => ({
            role: msg.role,
            content: msg.content
        }));

        // Prepare the request body for Responses API
        const requestBody: any = {
            input: input,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            max_output_tokens: modelConfig.outputTokenLimit || 4096,
            stream: true,
            store: true
        };

        // Add previous_response_id for conversation continuity
        if (this.previousResponseId) {
            // eslint-disable-next-line @typescript-eslint/naming-convention
            requestBody.previous_response_id = this.previousResponseId;
        }

        // Add model name - use deploymentName if provided, otherwise use model name
        const modelName = this.deploymentName || modelConfig.deploymentName || modelConfig.name;
        if (modelName) {
            requestBody.model = modelName;
        }

        console.log('🚀 Sending request to Responses API');
        console.log('📍 Endpoint:', this.endpoint);
        console.log('📋 Request body:', JSON.stringify(requestBody, null, 2));

        let fullResponse = '';

        // Make the streaming API request
        const response = await axios.post(
            this.endpoint,
            requestBody,
            {
                headers: {
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'Content-Type': 'application/json',
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'api-key': this.apiKey
                },
                responseType: 'stream',
                timeout: this.streamingTimeoutMs
            }
        );

        console.log('✅ Response received, status:', response.status);

        // Process the stream
        await new Promise<void>((resolve, reject) => {
            response.data.on('data', (chunk: Buffer) => {
                const lines = chunk.toString('utf-8').split('\n').filter(line => line.trim() !== '');
                
                for (const line of lines) {
                    const trimmedLine = line.trim();
                    if (trimmedLine === 'data: [DONE]') {
                        continue;
                    }
                    
                    if (trimmedLine.startsWith('data: ')) {
                        try {
                            const jsonStr = trimmedLine.substring(6);
                            const parsed = JSON.parse(jsonStr);
                            
                            // Log the parsed response for debugging
                            console.log('📦 Responses API chunk:', JSON.stringify(parsed));
                            
                            // Store response ID for conversation continuity
                            if (parsed.id) {
                                this.previousResponseId = parsed.id;
                            }
                            
                            // Extract content from Responses API format
                            // Try multiple possible locations for content
                            let content: string | undefined;
                            
                            // Check for streaming delta format
                            if (parsed.delta?.content) {
                                content = parsed.delta.content;
                            }
                            // Check for output_items format
                            else if (parsed.output_items?.length > 0) {
                                const item = parsed.output_items[0];
                                content = item.content || item.text;
                            }
                            // Check for choices format (fallback for compatibility)
                            else if (parsed.choices?.length > 0) {
                                content = parsed.choices[0]?.delta?.content || parsed.choices[0]?.message?.content;
                            }
                            // Check for direct content field
                            else if (parsed.content) {
                                content = parsed.content;
                            }
                            // Check for text field
                            else if (parsed.text) {
                                content = parsed.text;
                            }
                            
                            if (content) {
                                fullResponse += content;
                                onChunk(content);
                            } else {
                                console.warn('⚠️ No content found in chunk:', Object.keys(parsed));
                            }
                        } catch (e) {
                            // Skip invalid JSON chunks
                            console.warn('Failed to parse chunk:', e);
                        }
                    }
                }
            });

            response.data.on('end', () => {
                console.log('✅ Stream ended. Total response length:', fullResponse.length);
                resolve();
            });

            response.data.on('error', (error: Error) => {
                console.error('❌ Stream error:', error);
                reject(error);
            });
        });

        // Add assistant message to history
        this.conversationHistory.push({
            role: 'assistant',
            content: fullResponse
        });

        // Trim history if it exceeds maxHistoryItems setting
        if (this.conversationHistory.length > this.maxHistoryItems) {
            this.conversationHistory = this.conversationHistory.slice(-this.maxHistoryItems);
        }

        if (onComplete) {
            onComplete();
        }

        return fullResponse;
    }

    /**
     * Streaming with traditional Azure OpenAI Chat Completions API
     */
    private async sendMessageStreamChatCompletions(
        userMessage: string,
        modelConfig: ModelConfig,
        onChunk: (chunk: string) => void,
        onComplete?: () => void
    ): Promise<string> {
        // Add user message to history
        this.conversationHistory.push({
            role: 'user',
            content: userMessage
        });

        // Prepare the request body with streaming enabled
        const requestBody = {
            messages: this.conversationHistory,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            max_tokens: modelConfig.outputTokenLimit || 4096,
            temperature: this.temperature,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            top_p: 0.95,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            frequency_penalty: 0,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            presence_penalty: 0,
            stream: true
        };

        let fullResponse = '';

        // Make the streaming API request
        const response = await axios.post(
            this.endpoint,
            requestBody,
            {
                headers: {
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'Content-Type': 'application/json',
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'api-key': this.apiKey
                },
                responseType: 'stream',
                timeout: this.streamingTimeoutMs
            }
        );

        // Process the stream
        await new Promise<void>((resolve, reject) => {
            response.data.on('data', (chunk: Buffer) => {
                const lines = chunk.toString('utf-8').split('\n').filter(line => line.trim() !== '');
                
                for (const line of lines) {
                    const trimmedLine = line.trim();
                    if (trimmedLine === 'data: [DONE]') {
                        continue;
                    }
                    
                    if (trimmedLine.startsWith('data: ')) {
                        try {
                            const jsonStr = trimmedLine.substring(6);
                            const parsed = JSON.parse(jsonStr);
                            const content = parsed.choices?.[0]?.delta?.content;
                            
                            if (content) {
                                fullResponse += content;
                                onChunk(content);
                            }
                        } catch (e) {
                            // Skip invalid JSON chunks
                        }
                    }
                }
            });

            response.data.on('end', () => {
                resolve();
            });

            response.data.on('error', (error: Error) => {
                reject(error);
            });
        });

        // Add assistant message to history
        this.conversationHistory.push({
            role: 'assistant',
            content: fullResponse
        });

        // Trim history if it exceeds maxHistoryItems setting
        if (this.conversationHistory.length > this.maxHistoryItems) {
            this.conversationHistory = this.conversationHistory.slice(-this.maxHistoryItems);
        }

        if (onComplete) {
            onComplete();
        }

        return fullResponse;
    }

    public async sendMessage(userMessage: string, modelConfig: ModelConfig): Promise<string> {
        try {
            if (this.isResponsesAPI) {
                return await this.sendMessageResponsesAPI(userMessage, modelConfig);
            } else {
                return await this.sendMessageChatCompletions(userMessage, modelConfig);
            }
        } catch (error) {
            console.error('Azure API Error:', error);
            
            if (axios.isAxiosError(error)) {
                if (error.response) {
                    const errorMessage = error.response.data?.error?.message || error.response.statusText;
                    throw new Error(`Azure API Error (${error.response.status}): ${errorMessage}`);
                } else if (error.request) {
                    throw new Error('No response from Azure API. Please check your network connection and endpoint URL.');
                } else {
                    throw new Error(`Request setup error: ${error.message}`);
                }
            }
            
            throw new Error(`Failed to communicate with Azure: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Non-streaming with Azure AI Foundry Models API (Responses API)
     */
    private async sendMessageResponsesAPI(userMessage: string, modelConfig: ModelConfig): Promise<string> {
        // Add user message to history
        this.conversationHistory.push({
            role: 'user',
            content: userMessage
        });

        // Convert conversation history to input format
        const input = this.conversationHistory.map(msg => ({
            role: msg.role,
            content: msg.content
        }));

        // Prepare the request body
        const requestBody: any = {
            input: input,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            max_output_tokens: modelConfig.outputTokenLimit || 4096,
            store: true
        };

        // Add previous_response_id for conversation continuity
        if (this.previousResponseId) {
            // eslint-disable-next-line @typescript-eslint/naming-convention
            requestBody.previous_response_id = this.previousResponseId;
        }

        // Add model name - use deploymentName if provided, otherwise use model name
        const modelName = this.deploymentName || modelConfig.deploymentName || modelConfig.name;
        if (modelName) {
            requestBody.model = modelName;
        }

        console.log('🚀 Sending non-streaming request to Responses API');
        console.log('📍 Endpoint:', this.endpoint);
        console.log('📋 Request body:', JSON.stringify(requestBody, null, 2));

        // Make the API request
        const response = await axios.post(
            this.endpoint,
            requestBody,
            {
                headers: {
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'Content-Type': 'application/json',
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'api-key': this.apiKey
                },
                timeout: this.nonStreamingTimeoutMs
            }
        );

        // Log the full response for debugging
        console.log('📦 Responses API full response:', JSON.stringify(response.data, null, 2));

        // Store response ID for conversation continuity
        if (response.data.id) {
            this.previousResponseId = response.data.id;
        }

        // Extract the assistant's response from Responses API format
        // Try multiple possible locations for content with detailed logging
        let assistantMessage: string | undefined;
        
        console.log('🔍 Searching for content in response...');
        console.log('Available top-level keys:', Object.keys(response.data));
        
        // Check for output_text first (SDK convenience property)
        if (response.data.output_text && typeof response.data.output_text === 'string') {
            assistantMessage = response.data.output_text;
            console.log('✓ Extracted content from output_text (convenience property)');
        }
        // Check for output array format (most common in Responses API)
        else if (response.data.output && Array.isArray(response.data.output) && response.data.output.length > 0) {
            console.log('✓ Found output array with', response.data.output.length, 'items');
            
            // Find the first message item (skip reasoning items)
            const messageOutput = response.data.output.find((item: any) => item.type === 'message');
            
            if (messageOutput) {
                console.log('Message output item keys:', Object.keys(messageOutput));
                console.log('Message output item type:', messageOutput.type);
                
                // Responses API structure: output[].content[0].text (where output item type is 'message')
                if (Array.isArray(messageOutput.content) && messageOutput.content.length > 0) {
                    const contentItem = messageOutput.content[0];
                    console.log('Content item type:', contentItem.type);
                    
                    if (contentItem.type === 'output_text' && contentItem.text) {
                        assistantMessage = contentItem.text;
                        console.log('✓ Extracted content from message output item content[0].text (Responses API format)');
                    } else if (contentItem.text) {
                        assistantMessage = contentItem.text;
                        console.log('✓ Extracted content from message output item content[0].text');
                    }
                }
                // Fallback to old parsing logic for other formats
                else if (messageOutput.content && typeof messageOutput.content === 'string') {
                    assistantMessage = messageOutput.content;
                    console.log('✓ Extracted content from message output item content (string)');
                } else if (messageOutput.text) {
                    assistantMessage = messageOutput.text;
                    console.log('✓ Extracted content from message output item text');
                } else if (messageOutput.message?.content) {
                    assistantMessage = messageOutput.message.content;
                    console.log('✓ Extracted content from message output item message.content');
                }
            } else {
                console.log('⚠ No message type item found in output array, trying first item');
                // Fallback to first item if no message type found
                const firstOutput = response.data.output[0];
                console.log('First output item keys:', Object.keys(firstOutput));
                console.log('First output item type:', firstOutput.type);
                
                if (firstOutput.type === 'message' && Array.isArray(firstOutput.content) && firstOutput.content.length > 0) {
                    const contentItem = firstOutput.content[0];
                    if (contentItem.text) {
                        assistantMessage = contentItem.text;
                        console.log('✓ Extracted content from output[0].content[0].text');
                    }
                }
            }
        }
        // Check for output_items format
        else if (response.data.output_items?.length > 0) {
            console.log('✓ Found output_items array');
            const item = response.data.output_items[0];
            assistantMessage = item.content || item.text;
            console.log('✓ Extracted content from output_items');
        }
        // Check for choices format (fallback for compatibility)
        else if (response.data.choices?.length > 0) {
            console.log('✓ Found choices array');
            assistantMessage = response.data.choices[0]?.message?.content;
            console.log('✓ Extracted content from choices[0].message.content');
        }
        // Check for direct content field
        else if (response.data.content) {
            console.log('✓ Found direct content field');
            assistantMessage = response.data.content;
        }
        // Check for text field
        else if (response.data.text) {
            console.log('✓ Found text field');
            assistantMessage = response.data.text;
        }
        // Check for message.content format
        else if (response.data.message?.content) {
            console.log('✓ Found message.content field');
            assistantMessage = response.data.message.content;
        }
        
        if (!assistantMessage) {
            console.error('❌ No content found in response after checking all known locations');
            console.error('Full response structure:', JSON.stringify(response.data, null, 2));
            throw new Error('No content found in API response. Please check the logs for response structure.');
        }

        console.log('✅ Successfully extracted response, length:', assistantMessage.length);

        // Add assistant message to history
        this.conversationHistory.push({
            role: 'assistant',
            content: assistantMessage
        });

        // Trim history if it exceeds maxHistoryItems setting
        if (this.conversationHistory.length > this.maxHistoryItems) {
            this.conversationHistory = this.conversationHistory.slice(-this.maxHistoryItems);
        }

        return assistantMessage;
    }

    /**
     * Non-streaming with traditional Azure OpenAI Chat Completions API
     */
    private async sendMessageChatCompletions(userMessage: string, modelConfig: ModelConfig): Promise<string> {
        // Add user message to history
        this.conversationHistory.push({
            role: 'user',
            content: userMessage
        });

        // Prepare the request body
        const requestBody: AzureRequestBody = {
            messages: this.conversationHistory,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            max_tokens: modelConfig.outputTokenLimit || 4096,
            temperature: this.temperature,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            top_p: 0.95,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            frequency_penalty: 0,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            presence_penalty: 0
        };

        // Make the API request
        const response = await axios.post<AzureResponse>(
            this.endpoint,
            requestBody,
            {
                headers: {
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'Content-Type': 'application/json',
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    'api-key': this.apiKey
                },
                timeout: this.nonStreamingTimeoutMs
            }
        );

        // Extract the assistant's response
        const assistantMessage = response.data.choices[0]?.message?.content || 'No response received';

        // Add assistant message to history
        this.conversationHistory.push({
            role: 'assistant',
            content: assistantMessage
        });

        // Trim history if it exceeds maxHistoryItems setting
        if (this.conversationHistory.length > this.maxHistoryItems) {
            this.conversationHistory = this.conversationHistory.slice(-this.maxHistoryItems);
        }

        return assistantMessage;
    }

    public clearHistory(): void {
        this.conversationHistory = [];
        this.previousResponseId = undefined;
    }

    public getHistory(): AzureMessage[] {
        return [...this.conversationHistory];
    }
}
