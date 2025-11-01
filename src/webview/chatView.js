const vscode = acquireVsCodeApi();
const chatContainer = document.getElementById('chatContainer');
const messageInput = document.getElementById('messageInput');
const sendButton = document.getElementById('sendButton');
const modelSelector = document.getElementById('modelSelector');
const modeSelector = document.getElementById('modeSelector');
const stopButton = document.getElementById('stopButton');
const clearButton = document.getElementById('clearButton');

// Context picker elements
const contextSelector = document.getElementById('contextSelector');
const contextFilesDiv = document.getElementById('contextFiles');

let currentContext = null;
let isLoading = false;
let models = [];
let currentMode = '';
let contextFiles = []; // Array of {path: string, source: 'user' | 'focus'}
let currentStreamingMessage = null;
let streamingContent = '';
let currentFocusedFile = null;

// Context selector change handler
contextSelector.addEventListener('change', function() {
    const value = this.value;
    
    if (value) {
        switch(value) {
            case 'focused':
                vscode.postMessage({ type: 'addFocusedFile' });
                break;
            case 'open':
                vscode.postMessage({ type: 'addOpenFiles' });
                break;
            case 'files':
                vscode.postMessage({ type: 'pickFiles' });
                break;
            case 'folder':
                vscode.postMessage({ type: 'pickFolder' });
                break;
        }
        
        // Reset selector to default
        this.selectedIndex = 0;
    }
});

// Context file management
function updateContextFilesDisplay() {
    if (contextFiles.length === 0) {
        contextFilesDiv.innerHTML = '<span style="font-size: 11px; color: var(--vscode-descriptionForeground);">No context files selected</span>';
    } else {
        // Always show popup list for any number of files
        contextFilesDiv.innerHTML = '';
        
        // Add summary button with popup showing ALL files
        const summary = document.createElement('div');
        summary.className = 'context-summary';
        summary.innerHTML = `
            <span>📎 ${contextFiles.length} file(s) attached</span>
            <span class="context-summary-icon">▼</span>
        `;
        
        const popup = createContextPopup();
        summary.appendChild(popup);
        
        summary.onclick = (e) => {
            e.stopPropagation();
            const icon = summary.querySelector('.context-summary-icon');
            icon.classList.toggle('expanded');
            
            // Determine if popup should appear above or below
            const rect = summary.getBoundingClientRect();
            const spaceBelow = window.innerHeight - rect.bottom;
            const spaceAbove = rect.top;
            const popupHeight = 300; // max-height from CSS
            
            // If not enough space below but more space above, show popup above
            if (spaceBelow < popupHeight && spaceAbove > spaceBelow) {
                popup.classList.add('popup-above');
            } else {
                popup.classList.remove('popup-above');
            }
            
            popup.classList.toggle('visible');
        };
        
        contextFilesDiv.appendChild(summary);
        
        // Close popup when clicking outside
        document.addEventListener('click', function closePopup(e) {
            if (!summary.contains(e.target)) {
                popup.classList.remove('visible');
                popup.classList.remove('popup-above');
                const icon = summary.querySelector('.context-summary-icon');
                icon.classList.remove('expanded');
            }
        });
    }
}

function createContextPopup() {
    const popup = document.createElement('div');
    popup.className = 'context-popup';
    
    // Header
    const header = document.createElement('div');
    header.className = 'context-popup-header';
    header.innerHTML = `
        <span>All Context Files (${contextFiles.length})</span>
        <span class="context-popup-clear-all">Clear All</span>
    `;
    
    const clearAllBtn = header.querySelector('.context-popup-clear-all');
    clearAllBtn.onclick = (e) => {
        e.stopPropagation();
        contextFiles = [];
        updateContextFilesDisplay();
    };
    
    popup.appendChild(header);
    
    // File list
    contextFiles.forEach((fileObj, index) => {
        const item = document.createElement('div');
        item.className = 'context-popup-item';
        item.title = fileObj.path;
        
        const filename = document.createElement('span');
        filename.className = 'context-popup-filename';
        filename.textContent = fileObj.path;
        
        const sourceLabel = document.createElement('span');
        sourceLabel.className = 'context-popup-source' + (fileObj.source === 'focus' ? ' focus' : '');
        sourceLabel.textContent = fileObj.source === 'focus' ? 'FOCUS' : 'USER';
        
        const removeBtn = document.createElement('span');
        removeBtn.className = 'context-popup-remove';
        removeBtn.textContent = '×';
        removeBtn.onclick = (e) => {
            e.stopPropagation();
            removeContextFile(index);
        };
        
        item.appendChild(filename);
        item.appendChild(sourceLabel);
        item.appendChild(removeBtn);
        popup.appendChild(item);
    });
    
    return popup;
}

function removeContextFile(index) {
    contextFiles.splice(index, 1);
    updateContextFilesDisplay();
}

function addContextFiles(files, source = 'user') {
    console.log('addContextFiles called with:', files, 'source:', source);
    console.log('contextFiles before:', JSON.stringify(contextFiles));
    
    // Remove any existing focus files if adding a new focus file
    if (source === 'focus') {
        contextFiles = contextFiles.filter(f => f.source !== 'focus');
    }
    
    // Avoid duplicates
    files.forEach(filePath => {
        const exists = contextFiles.find(f => f.path === filePath);
        console.log('Checking file:', filePath, 'exists:', !!exists);
        if (!exists) {
            contextFiles.push({ path: filePath, source: source });
            console.log('Added file:', filePath);
        } else {
            console.log('Skipped duplicate:', filePath);
        }
    });
    
    console.log('contextFiles after:', JSON.stringify(contextFiles));
    updateContextFilesDisplay();
}

function handleFocusedFileChange(file) {
    currentFocusedFile = file;
    
    if (file) {
        // Remove old focus file and add new one
        addContextFiles([file], 'focus');
    } else {
        // Remove focus files when no file is focused
        contextFiles = contextFiles.filter(f => f.source !== 'focus');
        updateContextFilesDisplay();
    }
}

// Auto-resize textarea
messageInput.addEventListener('input', function() {
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 100) + 'px';
});

// Send message on Enter (Shift+Enter for new line)
messageInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
});

sendButton.addEventListener('click', sendMessage);

// Stop button handler
stopButton.addEventListener('click', function() {
    vscode.postMessage({
        type: 'stopChat'
    });
});

// Clear button handler
clearButton.addEventListener('click', function() {
    vscode.postMessage({
        type: 'clearChat'
    });
});

// Handle model selector change
modelSelector.addEventListener('change', function() {
    updatePlaceholder();
});

function updatePlaceholder() {
    const hasModel = modelSelector.selectedIndex > 0;
    const hasMode = currentMode !== '';
    
    if (!hasModel || !hasMode) {
        if (!hasModel && !hasMode) {
            messageInput.placeholder = 'Select model and mode first...';
        } else if (!hasModel) {
            messageInput.placeholder = 'Select a model first...';
        } else {
            messageInput.placeholder = 'Select a mode first...';
        }
    } else {
        if (currentMode === 'agent') {
            messageInput.placeholder = 'Describe a complex task for the agent to solve...';
        } else {
            messageInput.placeholder = 'Type your message...';
        }
    }
}

// Handle mode selector change
modeSelector.addEventListener('change', function() {
    currentMode = this.value;
    
    // Update UI to indicate mode
    if (currentMode === 'agent') {
        addMessage('🤖 Agent mode activated. The AI will break down your task into steps and solve it iteratively.', 'bot');
    } else if (currentMode === 'chat') {
        addMessage('💬 Chat mode activated. You can have a conversation with the AI.', 'bot');
    }
    
    updatePlaceholder();
});

function sendMessage() {
    const message = messageInput.value.trim();
    if (!message || isLoading) {
        return;
    }

    // Check if mode is selected
    if (!currentMode) {
        addMessage('Please select a mode (Chat or Agent) first', 'error');
        return;
    }

    const selectedModel = models[modelSelector.selectedIndex - 1];
    if (!selectedModel) {
        addMessage('Please select a model first', 'error');
        return;
    }

    // Add user message with context badge if files are selected
    let userMessageDisplay = message;
    if (contextFiles.length > 0) {
        userMessageDisplay = `📎 ${contextFiles.length} file(s) attached\n\n${message}`;
    }
    addMessage(userMessageDisplay, 'user');

    // Clear input
    messageInput.value = '';
    messageInput.style.height = 'auto';

    // Extract just the file paths for sending to extension
    const filePaths = contextFiles.map(f => f.path);

    // Send to extension with current mode and context files
    vscode.postMessage({
        type: 'sendMessage',
        message: message,
        selectedModel: selectedModel,
        mode: currentMode,
        contextFiles: filePaths.length > 0 ? filePaths : undefined
    });
}

function addMessage(text, type) {
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message ' + type;
    
    // Enhanced HTML and markdown formatting
    let formattedText = text;
    
    // Handle code blocks using a different approach
    const codeBlockMarker = String.fromCharCode(96) + String.fromCharCode(96) + String.fromCharCode(96);
    while (formattedText.includes(codeBlockMarker)) {
        const start = formattedText.indexOf(codeBlockMarker);
        const end = formattedText.indexOf(codeBlockMarker, start + 3);
        if (end === -1) break;
        
        const codeContent = formattedText.substring(start + 3, end);
        const replacement = '<pre><code>' + codeContent.trim() + '</code></pre>';
        formattedText = formattedText.substring(0, start) + replacement + formattedText.substring(end + 3);
    }
    
    // Handle inline code
    const backtick = String.fromCharCode(96);
    const inlineCodeRegex = new RegExp(backtick + '([^' + backtick + '\\n]+)' + backtick, 'g');
    formattedText = formattedText.replace(inlineCodeRegex, '<code>$1</code>');
    
    // Handle headers by line processing
    const lines = formattedText.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('### ')) {
            lines[i] = '<h3>' + line.substring(4) + '</h3>';
        } else if (line.startsWith('## ')) {
            lines[i] = '<h2>' + line.substring(3) + '</h2>';
        } else if (line.startsWith('# ')) {
            lines[i] = '<h1>' + line.substring(2) + '</h1>';
        }
    }
    formattedText = lines.join('\n');
    
    // Handle bold text
    formattedText = formattedText.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    
    // Handle italic text  
    formattedText = formattedText.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    
    // Handle strikethrough
    formattedText = formattedText.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    
    // Convert line breaks
    formattedText = formattedText.replace(/\n/g, '<br>');
    
    // Simple URL detection and linking
    const urlRegex = new RegExp('(https?://[^\\s<>]+)', 'g');
    formattedText = formattedText.replace(urlRegex, '<a href="$1" target="_blank">$1</a>');
    
    messageDiv.innerHTML = formattedText;
    chatContainer.appendChild(messageDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function updateLoadingState(loading) {
    isLoading = loading;
    sendButton.disabled = loading;
    messageInput.disabled = loading;
    stopButton.disabled = !loading;
    
    if (loading) {
        const loadingDiv = document.createElement('div');
        loadingDiv.className = 'loading';
        loadingDiv.id = 'loadingIndicator';
        loadingDiv.textContent = 'Thinking...';
        chatContainer.appendChild(loadingDiv);
    } else {
        const loadingDiv = document.getElementById('loadingIndicator');
        if (loadingDiv) {
            loadingDiv.remove();
        }
    }
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function createStreamingMessage() {
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message bot streaming';
    chatContainer.appendChild(messageDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return messageDiv;
}

function updateStreamingMessage(messageDiv, content) {
    messageDiv.innerHTML = formatMessageContent(content);
    attachCodePopupHandlers(messageDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function finalizeStreamingMessage(messageDiv, content) {
    messageDiv.classList.remove('streaming');
    messageDiv.innerHTML = formatMessageContent(content);
    attachCodePopupHandlers(messageDiv);
}

function formatMessageContent(text) {
    let formattedText = text;
    
    // Handle code blocks with popup functionality
    const codeBlockMarker = String.fromCharCode(96) + String.fromCharCode(96) + String.fromCharCode(96);
    let codeBlockIndex = 0;
    while (formattedText.includes(codeBlockMarker)) {
        const start = formattedText.indexOf(codeBlockMarker);
        const end = formattedText.indexOf(codeBlockMarker, start + 3);
        if (end === -1) break;
        
        const codeContent = formattedText.substring(start + 3, end);
        const lines = codeContent.split('\n');
        const language = lines[0].trim();
        const code = lines.slice(1).join('\n').trim();
        
        // Create code block with popup button
        const replacement = `<div class="code-block-container">
            <div class="code-block-header">
                <span class="code-language">${language || 'code'}</span>
                <button class="code-popup-btn" data-code-index="${codeBlockIndex}" title="Open in popup">⤢</button>
            </div>
            <pre class="code-content"><code>${escapeHtml(code)}</code></pre>
        </div>`;
        
        formattedText = formattedText.substring(0, start) + replacement + formattedText.substring(end + 3);
        codeBlockIndex++;
    }
    
    // Handle inline code
    const backtick = String.fromCharCode(96);
    const inlineCodeRegex = new RegExp(backtick + '([^' + backtick + '\\n]+)' + backtick, 'g');
    formattedText = formattedText.replace(inlineCodeRegex, '<code>$1</code>');
    
    // Handle headers by line processing
    const lines = formattedText.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('### ')) {
            lines[i] = '<h3>' + line.substring(4) + '</h3>';
        } else if (line.startsWith('## ')) {
            lines[i] = '<h2>' + line.substring(3) + '</h2>';
        } else if (line.startsWith('# ')) {
            lines[i] = '<h1>' + line.substring(2) + '</h1>';
        }
    }
    formattedText = lines.join('\n');
    
    // Handle bold text
    formattedText = formattedText.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    
    // Handle italic text  
    formattedText = formattedText.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    
    // Handle strikethrough
    formattedText = formattedText.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    
    // Convert line breaks
    formattedText = formattedText.replace(/\n/g, '<br>');
    
    // Simple URL detection and linking
    const urlRegex = new RegExp('(https?://[^\\s<>]+)', 'g');
    formattedText = formattedText.replace(urlRegex, '<a href="$1" target="_blank">$1</a>');
    
    return formattedText;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function attachCodePopupHandlers(messageDiv) {
    const popupButtons = messageDiv.querySelectorAll('.code-popup-btn');
    popupButtons.forEach(btn => {
        btn.onclick = (e) => {
            e.preventDefault();
            const codeBlock = btn.closest('.code-block-container');
            const codeContent = codeBlock.querySelector('.code-content code').textContent;
            const language = codeBlock.querySelector('.code-language').textContent;
            showCodePopup(codeContent, language);
        };
    });
}

function showCodePopup(code, language) {
    // Create popup overlay
    const overlay = document.createElement('div');
    overlay.className = 'code-popup-overlay';
    
    const popup = document.createElement('div');
    popup.className = 'code-popup';
    
    const header = document.createElement('div');
    header.className = 'code-popup-header';
    header.innerHTML = `
        <span class="code-popup-title">Code: ${language}</span>
        <button class="code-popup-close" title="Close">✕</button>
    `;
    
    const content = document.createElement('div');
    content.className = 'code-popup-content';
    content.innerHTML = `<pre><code>${escapeHtml(code)}</code></pre>`;
    
    const actions = document.createElement('div');
    actions.className = 'code-popup-actions';
    actions.innerHTML = `
        <button class="code-popup-action" id="copyCodeBtn">📋 Copy Code</button>
    `;
    
    popup.appendChild(header);
    popup.appendChild(content);
    popup.appendChild(actions);
    overlay.appendChild(popup);
    document.body.appendChild(overlay);
    
    // Close handlers
    const closePopup = () => {
        overlay.remove();
    };
    
    overlay.onclick = (e) => {
        if (e.target === overlay) {
            closePopup();
        }
    };
    
    header.querySelector('.code-popup-close').onclick = closePopup;
    
    // Copy handler
    document.getElementById('copyCodeBtn').onclick = () => {
        navigator.clipboard.writeText(code).then(() => {
            const btn = document.getElementById('copyCodeBtn');
            const originalText = btn.textContent;
            btn.textContent = '✓ Copied!';
            setTimeout(() => {
                btn.textContent = originalText;
            }, 2000);
        });
    };
}

// Handle messages from extension
window.addEventListener('message', event => {
    const message = event.data;
    console.log('Webview received message type:', message.type);

    switch (message.type) {
        case 'initialConfig':
            console.log('Received initialConfig:', message.config);
            models = message.config.models;
            console.log('Setting models array to:', models);
            updateModelSelector(models);
            console.log('About to apply defaults...');
            applyDefaults(message.config);
            console.log('Defaults applied');
            break;
        case 'models':
            console.log('Received models update');
            models = message.models;
            updateModelSelector(models);
            break;
        case 'streamStart':
            streamingContent = '';
            currentStreamingMessage = createStreamingMessage();
            break;
        case 'streamChunk':
            if (currentStreamingMessage) {
                streamingContent += message.chunk;
                updateStreamingMessage(currentStreamingMessage, streamingContent);
            }
            break;
        case 'streamEnd':
            if (currentStreamingMessage) {
                finalizeStreamingMessage(currentStreamingMessage, streamingContent);
                currentStreamingMessage = null;
                streamingContent = '';
            }
            break;
        case 'response':
            addMessage(message.message, 'bot');
            break;
        case 'error':
            addMessage('Error: ' + message.message, 'error');
            break;
        case 'info':
            addMessage(message.message, 'bot');
            break;
        case 'loading':
            updateLoadingState(message.value);
            break;
        case 'chatStopped':
            if (currentStreamingMessage) {
                finalizeStreamingMessage(currentStreamingMessage, streamingContent);
                currentStreamingMessage = null;
                streamingContent = '';
            }
            addMessage('⏹ Request stopped by user', 'bot');
            updateLoadingState(false);
            break;
        case 'clearChat':
            clearChatMessages();
            break;
        case 'filesSelected':
            addContextFiles(message.files, message.source || 'user');
            break;
        case 'folderSelected':
            addContextFiles(message.files, message.source || 'user');
            break;
        case 'focusedFileChanged':
            handleFocusedFileChange(message.file);
            break;
        case 'agentProgress':
            // Show agent progress with markdown formatting
            const progressDiv = document.createElement('div');
            progressDiv.className = 'message bot';
            
            // Format the message with markdown support
            let formattedProgress = message.message;
            
            // Handle code blocks
            const codeBlockMarker = String.fromCharCode(96) + String.fromCharCode(96) + String.fromCharCode(96);
            while (formattedProgress.includes(codeBlockMarker)) {
                const start = formattedProgress.indexOf(codeBlockMarker);
                const end = formattedProgress.indexOf(codeBlockMarker, start + 3);
                if (end === -1) break;
                
                const codeContent = formattedProgress.substring(start + 3, end);
                const replacement = '<pre><code>' + codeContent.trim() + '</code></pre>';
                formattedProgress = formattedProgress.substring(0, start) + replacement + formattedProgress.substring(end + 3);
            }
            
            // Handle inline code
            const backtick = String.fromCharCode(96);
            const inlineCodeRegex = new RegExp(backtick + '([^' + backtick + '\\n]+)' + backtick, 'g');
            formattedProgress = formattedProgress.replace(inlineCodeRegex, '<code>$1</code>');
            
            // Handle headers
            const progressLines = formattedProgress.split('\n');
            for (let i = 0; i < progressLines.length; i++) {
                const line = progressLines[i];
                if (line.startsWith('### ')) {
                    progressLines[i] = '<h3>' + line.substring(4) + '</h3>';
                } else if (line.startsWith('## ')) {
                    progressLines[i] = '<h2>' + line.substring(3) + '</h2>';
                } else if (line.startsWith('# ')) {
                    progressLines[i] = '<h1>' + line.substring(2) + '</h1>';
                }
            }
            formattedProgress = progressLines.join('\n');
            
            // Handle bold text
            formattedProgress = formattedProgress.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
            
            // Handle italic text  
            formattedProgress = formattedProgress.replace(/\*([^*]+)\*/g, '<em>$1</em>');
            
            // Handle strikethrough
            formattedProgress = formattedProgress.replace(/~~([^~]+)~~/g, '<del>$1</del>');
            
            // Convert line breaks
            formattedProgress = formattedProgress.replace(/\n/g, '<br>');
            
            progressDiv.innerHTML = formattedProgress;
            chatContainer.appendChild(progressDiv);
            chatContainer.scrollTop = chatContainer.scrollHeight;
            break;
    }
});

function updateModelSelector(modelsList) {
    console.log('updateModelSelector called with', modelsList.length, 'models');
    modelSelector.innerHTML = '<option value="">Select a model...</option>';
    modelsList.forEach((model, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = `${model.name} (${model.provider})`;
        modelSelector.appendChild(option);
    });
    console.log('Model selector now has', modelSelector.options.length, 'options');
}

function clearChatMessages() {
    // Remove all messages except keep the welcome message structure
    chatContainer.innerHTML = '';
    
    // Add a fresh welcome message
    const welcomeDiv = document.createElement('div');
    welcomeDiv.className = 'message bot';
    welcomeDiv.id = 'welcomeMessage';
    welcomeDiv.textContent = 'Chat cleared. Ready for a new conversation!';
    chatContainer.appendChild(welcomeDiv);
    
    // Reset context
    currentContext = null;
    contextFiles = [];
    updateContextFilesDisplay();
}

function applyDefaults(config) {
    // Update welcome message
    const welcomeMessage = document.getElementById('welcomeMessage');
    const hasDefaultMode = config.defaultMode && config.defaultMode !== '';
    const hasDefaultModel = config.defaultModel && config.defaultModel !== '';
    
    if (hasDefaultMode || hasDefaultModel) {
        let message = 'Welcome to IDE-Mate! ';
        if (hasDefaultMode && hasDefaultModel) {
            message += `Loaded with ${config.defaultMode} mode and ${config.defaultModel} model. Ready to chat!`;
        } else if (hasDefaultMode) {
            message += `Loaded with ${config.defaultMode} mode. Please select a model to start.`;
        } else if (hasDefaultModel) {
            message += `Loaded with ${config.defaultModel} model. Please select a mode to start.`;
        }
        else {
            message += 'Please select both a model and a mode (Chat or Agent) to start chatting.';
        }
        welcomeMessage.textContent = message;
    } else {
        welcomeMessage.textContent = 'Welcome to IDE-Mate! Please select both a model and a mode (Chat or Agent) to start chatting.';
    }
    
    // Apply default mode
    if (config.defaultMode) {
        modeSelector.value = config.defaultMode;
        currentMode = config.defaultMode;
    }
    
    // Apply default model
    if (config.defaultModel && config.models.length > 0) {
        console.log('Applying default model:', config.defaultModel);
        console.log('Available models:', config.models.map(m => m.name));
        const defaultModelIndex = config.models.findIndex(model => model.name === config.defaultModel);
        console.log('Found model at index:', defaultModelIndex);
        if (defaultModelIndex >= 0) {
            const targetIndex = defaultModelIndex + 1; // +1 because of "Select a model..." option
            console.log('Setting modelSelector.selectedIndex to:', targetIndex);
            console.log('modelSelector has', modelSelector.options.length, 'options');
            modelSelector.selectedIndex = targetIndex;
            console.log('After setting, modelSelector.selectedIndex is:', modelSelector.selectedIndex);
            console.log('Selected option text:', modelSelector.options[modelSelector.selectedIndex]?.textContent);
        } else {
            console.warn('Default model not found:', config.defaultModel);
            console.warn('Available model names:', config.models.map(m => m.name));
        }
    } else {
        console.log('Skipping default model application - defaultModel:', config.defaultModel, 'models count:', config.models?.length);
    }
    
    // Update placeholder after applying defaults
    updatePlaceholder();
}

// Adaptive layout for better usability
function adaptLayout() {
    const containerWidth = document.body.offsetWidth;
    const containerHeight = document.body.offsetHeight;
    const responsiveBreakpoint = window.RESPONSIVE_BREAKPOINT || 300;
    const minChatHeight = window.MIN_CHAT_HEIGHT || 400;
    
    // Add/remove narrow class for responsive styling
    if (containerWidth < responsiveBreakpoint) {
        document.body.classList.add('narrow-container');
    } else {
        document.body.classList.remove('narrow-container');
    }
    
    // Add/remove short class for responsive styling
    if (containerHeight < minChatHeight) {
        document.body.classList.add('short-container');
    } else {
        document.body.classList.remove('short-container');
    }
    
    // Ensure chat container scrolls properly
    const chatContainer = document.querySelector('.chat-container');
    if (chatContainer) {
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }
}

// Apply adaptive layout on load and resize
window.addEventListener('load', adaptLayout);
window.addEventListener('resize', adaptLayout);

// Use ResizeObserver to monitor container changes
if (window.ResizeObserver) {
    const resizeObserver = new ResizeObserver(adaptLayout);
    resizeObserver.observe(document.body);
}

// Initial adaptation
adaptLayout();