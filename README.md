---
language: ["en"]
tags: ["ai", "vscode", "extension", "intelligent", "chat", "assistant", "copilot", "productivity", "typescript"]
license: "apache-2.0"
version: v0.0.1
---

# 🤖 The IDE Mate

  - An intelligent chat assistant VS Code extension — seamless integration, zero friction.


## 🧠 Description

**The IDE Mate** is a powerful VS Code extension that integrates **intelligent chat capabilities directly into your development / design environment**. It supports multiple AI providers (Azure OpenAI, OpenAI, Anthropic) and offers both simple chat interactions and advanced agent-based workflows. The extension provides intelligent code assistance, file operations, and context-aware conversations right within your IDE.

This extension is designed to enhance developer and / or designer productivity by bringing **intelligent assistance directly to your workspace** with features like active file context, code search, file operations, and step-by-step agent execution.


## 💖 Sponsor

This project is freely available to everyone, but your support as a sponsor can make a real difference. By sponsoring, you help us unlock the resources needed to explore new experimental directions—ranging from advanced question and answers, and agentic workflows. Our long-term goal is to scale these efforts to well-known providers, services anf agents.

[🏷️ Sponshor this Project through GitHub](https://github.com/sponsors/koureasstavros) --and let your support shine through GitHub.

[🏷️ Sponshor this Project through PayPal](https://www.paypal.com/donate/?hosted_button_id=SBM7RHKF48W4A) --If you're looking for a donation platform other than GitHub.


## 🎯 Audience

This extension is perfect for:
- Analysts who need intelligent code analysis and file operations.
- Engineers seeking seamless AI integration in their coding workflow.
- Teams wanting to enhance productivity with context-aware AI assistance.
- Anyone who wants AI help without leaving their development environment.


## 🌟 Inspiration

This extension draws its spark from the modern evolution of developer tools and AI assistance:

- **VS Code Extensions Ecosystem** — providing the foundation for extensible, customizable development environments that adapt to individual developer needs.
- **GitHub Copilot Chat** — pioneering AI-powered coding assistance and demonstrating the transformative potential of AI in development workflows.
- **3d Party Vendors** — showing how conversational AI can become an integral part of the creative and problem-solving process.

These innovations inspired the vision of seamless AI integration that powers *The IDE Mate* — an extension built not just for automation, but for intelligent collaboration.

  - "Code with AI, not around it." – The IDE Mate Philosophy


## 🚀 Project Goals

This extension is structured around key targets designed to deliver meaningful developer experiences:

- ✅ Seamless AI integration directly within VS Code workspace.
- ✅ Context-aware conversations with active file(s) integration.
- ✅ Agent-based workflows for complex development or designment tasks.
- ✅ Support for multiple AI providers (Azure OpenAI, OpenAI, Anthropic).


## 🚼 Next Steps

Let's keep The IDE Mate evolving — and help it grow into the ultimate development companion!

This means:

- 📈 Expanding from basic chat to advanced workflow automations.
- 🧮 Embracing more AI providers, API types and model capabilities.
- 🛠️ Exploring deeper VS Code integration, workspace analysis, and code generation.
- 🧬 Bridging the gap between AI assistance and productivity — one conversation at a time.

The journey from simple chat to intelligent collaboration starts here. Let's build this mate right!


## ⚖️ License Summary

You're free to:

- ✅ **Use it** for any purpose — personal, educational, or commercial  
- 💡 **Suggest ideas** and contribute improvements  
- 🍴 **Fork it** and build upon the code  
- 💰 **Sell it** or use it in a product

As long as:

- 📌 You **reference the original author and project** clearly in any public distribution or commercial use


## 👨‍👩‍👧 Credits

The IDE Mate owes its lineage to innovative minds in the development and AI ecosystem:

- 👑 **Creator**: Koureas Stavros | Product Architect BI / AI — architect and craftsman of seamless AI integration
- 🧑‍🍼 **Assistant**: GitHub Copilot —co-pilot in code generation and development guidance  
- 💡 **Intelligence**: Various AI Models —and others providing conversational AI capabilities
- 🔧 **Platform Foundation**: VS Code Team —creators of the extensible platform that makes this integration possible

Together, they enabled the creation of this development companion that brings AI assistance directly to your coding workflow.

## 📋 Prerequisites

The IDE Mate doesn't ask for much—just a few essential things to get started:

- **VS Code**: Make sure you have Visual Studio Code installed (version 1.85.0 or higher). This is your development environment where the magic happens.
- **Node JS**: For development and building the extension (version 20.x or higher recommended). This is only needed if you plan to modify or build the extension yourself.
- **AI Provider Access**: You'll need API keys for at least one AI provider (Azure OpenAI, OpenAI, or Anthropic). The extension will guide you through configuration once installed.

## 🧪 Instructions
To get started with The IDE Mate, follow these simple setup steps to install and configure the extension for your development workflow.

![Engineering](material/lookandfeel.png)

**Install Extension**
  - You can access the code on GitHub (https://github.com/koureasstavros/TheIDEMate), simply clone the repository.
  - Open in VS Code
  - Navigate to the cloned repository
  - Run `npm install` to install dependencies
  - Run `npm run compile` to compile solution
  - Press F5 to launch extension development host

**Configure AI Providers**
  - Open VS Code Settings (Ctrl+, or Cmd+,)
  - Search for "The-IDE-Mate" in settings
  - Configure at least one AI provider:
    - **Azure OpenAI**: Set Endpoint URL, API Key, Deployment Name, and API Version
       - Supports Completions API
       - Supports with Responses API
    - **OpenAI**: Set API key from OpenAI
    - **Anthropic**: Set API key from Claude

**Start Using**
  - Open the Command Palette (Ctrl+Shift+P or Cmd+Shift+P)
  - Run "Open The-IDE-Mate Chat" to start your first conversation
  - Or click the chat icon in the Activity Bar (sidebar)

**Select Mode**
  - Choose between conversation modes (if default is not defined into settings of settings.json):
    - `chat` - Simple back-and-forth conversations with AI
    - `agent` - Advanced mode with file operations and workflow automation

**Select Model**
  - Choose between conversation models (if default is not defined into models of settings.json):
    - `model-x` - Select your model preference based on the defined list into settings.json

**Use Context**
  - Use context using the available options
    - Add Focused File
    - Add All Open Files
    - Browse Files...
    - Browse Folder...

**Interact**
  - Think about your problem and wait for the solution to be provided.

That's it!

## ⚙️ Configuration

These settings collectively define the extension behavior, where AI provider configurations—specified by endpoints, API keys, model names, and token limits—are optimized for your development workflow with timeout settings, temperature controls, and conversation management.

**Settings**

Settings section is used to control the behaviour of the extension

- **autoOpenOnStartup**
  - Type: bool
  - Values: [true, false]
  - What it is: Automatically opens the chat window when VS Code starts.
  - Usage: Enhances workflow by providing immediate access to AI assistance.
  - Impact: Improves productivity for users who rely heavily on AI guidance.

- **defaultMode**
  - Type: string
  - Values: ["chat", "agent"]
  - What it is: Sets the default conversation mode for new sessions.
  - Usage: "chat" for simple conversations, "agent" for complex workflows.
  - Impact: Determines the initial interface and available features.

- **defaultModel**
  - Type: string
  - Value: [e.g., "the-model-display-name"]
  - What it is: Sets the default conversation model for new sessions.
  - Usage: The model used while interacting with the intelligent chat.
  - Impact: Determines the initial interface and available features.

- **temperature**
  - Type: float
  - Values: [0.0 : 2.0]
  - What it is: Controls randomness in AI responses.
  - Usage: 0.0 for deterministic responses, 1.0 for balanced creativity, 2.0 for high creativity.
  - Impact: Lower values provide consistent answers, higher values encourage creative solutions.

- **streamingTimeout**:
  - Type: int
  - Values: [0 : XXX] seconds
  - What it is: Maximum time to wait for streaming responses.
  - Usage: Prevents hanging connections during long conversations.
  - Impact: Longer timeouts allow for complex processing but may delay error detection.

- **nonStreamingTimeout**:
  - Type: int
  - Values: [0 : XXX] seconds
  - What it is: Maximum time to wait for complete responses.
  - Usage: Fallback timeout for non-streaming operations.
  - Impact: Balances reliability with responsiveness for batch operations.

- **maxHistoryItems**:
  - Type: int
  - Values: [0 : 100]
  - What it is: Maximum number of conversation history items to retain.
  - Usage: Manages memory usage and conversation context.
  - Impact: More items provide better context but increase memory usage and token consumption.

**Models**

Models section is used to control the available models of the extension

- **name**
  - Type: string
  - Values: [e.g., "The-Model-GS"]
  - What it is: The identifier for a specific model to be displayed in the list.
  - Usage: Displayes the selected model name to use for a request within the list.
  - Impact: Affects model behavior, performance, and compatibility with client applications.

- **provider**:
  - Type: string
  - Values: ["azure", "openai", "anthropic"]
  - What it is: Specifies which AI service provider to use.
  - Usage: Determines the API endpoints and authentication methods.
  - Impact: Affects available models, pricing, and response characteristics.

- **url**
  - Type: string
  - Values: [e.g., "hub-proj-purpuse-region-001"]
  - What it is: The base URL for the API endpoint used to communicate with the AI provider.
  - Usage: Directs requests to the correct service location, whether cloud-hosted or self-hosted.
  - Impact: Determines connectivity, latency, and routing behavior for model interactions.

- **key**
  - Type: string
  - Values: [e.g., "xxxxxxxxxxxxxxxxxxxxxxxxxxx"]
  - What it is: The authentication token or API key required to access the AI service.
  - Usage: Validates the client’s identity and grants permission to use specific models or features.
  - Impact: Controls access level, usage quotas, and billing attribution.

- **deploymentName**
  - Type: string
  - Values: [e.g., "Model-GS"]
  - What it is: The identifier for a specific model deployment within the provider’s infrastructure.
  - Usage: Selects which model version or configuration to use for a request.
  - Impact: Affects model behavior, performance, and compatibility with client applications.

- **deploymentType**
  - Type: string
  - Values: ["completions", "responses"]
  - What it is: Specifies the type of model interface being used.
  - Usage: Determines how input is structured and how responses are generated.
  - Impact: Influences the format, capabilities, and expected output of the model.

- **apiVersion**
  - Type: string
  - Values: [e.g., "YYYY-MM-DD-preview"]
  - What it is: Indicates which version of the API to use when making requests.
  - Usage: Ensures compatibility with the provider’s latest features, updates, and deprecations.
  - Impact: Affects available functionality, error handling, and long-term support.

- **inputTokenLimit**
  - Type: int
  - Values: [1 : 1000000]
  - What it is: Maximum number of tokens that can be sent to the model in a single request.
  - Usage: Automatically manages context size and file reading operations.
  - Impact: Larger limits allow for more context but may increase costs and latency.

- **outputTokenLimit**
  - Type: int
  - Values: [1 : 1000000]
  - What it is: Maximum number of tokens the model can generate in a single response.
  - Usage: Controls response length and prevents runaway generation.
  - Impact: Higher limits allow for more detailed responses but increase processing time.


Below there is an example of how to put the configuration into the global settings.json:

```
"the-ide-mate.settings": {
      "autoOpenOnStartup": false,
      "defaultMode": "chat/agent",
      "defaultModel": "<your-default-model-display-name>",
      "maxHistoryItems": 50,
      "temperature": 1.0,
      "streamingTimeout": 600,
      "nonStreamingTimeout": 300
},
"the-ide-mate.models": [
      {
          "name": "<your-model-display-name>",
          "provider": "azure",
          "url": "https://<your-resource>.cognitiveservices.azure.com",        
          "key": "<your-api-key>",
          "deploymentName": "<your-deplyment-name>",
          "deploymentType": "completions",
          "apiVersion": "<your-api-version>",
          "inputTokenLimit": <your-model-max-token-input>,
          "outputTokenLimit": <your-model-max-token-output>
      },
      {
          "name": "<your-model-display-name>",
          "provider": "azure",
          "url": "https://<your-resource>.cognitiveservices.azure.com",
          "key": "<your-api-key>",
          "deploymentName": "<your-deplyment-name>",
          "deploymentType": "responses",
          "apiVersion": "<your-api-version>",
          "inputTokenLimit": <your-model-max-token-input>,
          "outputTokenLimit": <your-model-max-token-output>
      }
  ]
```