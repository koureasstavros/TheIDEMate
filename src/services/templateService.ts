import * as fs from 'fs';
import * as path from 'path';

/**
 * Template loader for managing prompt templates
 */
export class TemplateService {
    private static templateCache = new Map<string, string>();
    private static templatesDir: string;

    /**
     * Initialize the template loader with the templates directory
     */
    static initialize(extensionPath: string): void {
        this.templatesDir = path.join(extensionPath, 'src', 'templates');
    }

    /**
     * Load a template from file
     */
    private static loadTemplate(templateName: string): string {
        if (!this.templatesDir) {
            throw new Error('TemplateLoader not initialized. Call initialize() first.');
        }

        // Check cache first
        if (this.templateCache.has(templateName)) {
            return this.templateCache.get(templateName)!;
        }

        // Load from file
        const templatePath = path.join(this.templatesDir, templateName);
        
        try {
            const template = fs.readFileSync(templatePath, 'utf-8');
            this.templateCache.set(templateName, template);
            return template;
        } catch (error) {
            throw new Error(`Failed to load template "${templateName}": ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Render a template with variables
     */
    static render(templateName: string, variables: Record<string, string>): string {
        let template = this.loadTemplate(templateName);

        // Replace all variables in the format {{variableName}}
        for (const [key, value] of Object.entries(variables)) {
            const placeholder = `{{${key}}}`;
            template = template.split(placeholder).join(value);
        }

        // Check for any unreplaced variables
        const unreplaced = template.match(/\{\{([^}]+)\}\}/g);
        if (unreplaced) {
            console.warn(`Template "${templateName}" has unreplaced variables: ${unreplaced.join(', ')}`);
        }

        return template;
    }

    /**
     * Clear the template cache (useful for development/testing)
     */
    static clearCache(): void {
        this.templateCache.clear();
    }

    /**
     * Get planning template
     */
    static getPlanningTemplate(userMessage: string, contextInfo: string): string {
        return this.render('planningTemplate.txt', {
            userMessage,
            contextInfo
        });
    }

    /**
     * Get evaluation template
     */
    static getEvaluationTemplate(
        userMessage: string,
        executionContext: string,
        remainingPlanContext: string,
        nextStepNumber: string
    ): string {
        return this.render('evaluationRemplate.txt', {
            userMessage,
            executionContext,
            remainingPlanContext,
            nextStepNumber
        });
    }

    /**
     * Get code generation template
     */
    static getCodeGenerationTemplate(requirements: string, context: string): string {
        return this.render('codeGenerationTemplate.txt', {
            requirements,
            context: context ? `Context:\n${context}` : ''
        });
    }

    /**
     * Get code modification template
     */
    static getCodeModificationTemplate(requirements: string, context: string): string {
        return this.render('codeModificationTemplate.txt', {
            requirements,
            context: context ? `Context:\n${context}` : ''
        });
    }

    /**
     * Get summary template
     */
    static getSummaryTemplate(executionContext: string): string {
        return this.render('summaryTemplate.txt', {
            executionContext
        });
    }
}
