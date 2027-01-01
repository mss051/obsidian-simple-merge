import { App, Editor, Hotkey, Modal, Notice, Plugin, PluginSettingTab, Setting, SettingDefinitionItem, TFile, TFolder } from 'obsidian';

interface SimpleMergeSettings {
    defaultDestinationFolder: string;
    fileNamePrefix: string;
    separatorType: 'space' | 'hr' | 'pagebreak' | 'custom';
    separatorAmount: number;
    customSeparator: string;
    enableSyncMode: boolean;
    enableAutoSync: boolean;
}

const DEFAULT_SETTINGS: SimpleMergeSettings = {
    defaultDestinationFolder: '/',
    fileNamePrefix: 'Merged_',
    separatorType: 'space',
    separatorAmount: 1,
    customSeparator: '***',
    enableSyncMode: true,
    enableAutoSync: false
}

// Command IDs used up to version 1.0.4, and the ones that replaced them.
const RENAMED_COMMANDS: Record<string, string> = {
    'simple-merge-active-file': 'merge-active-file',
    'simple-merge-selected-links': 'merge-selected-links',
    'simple-merge-sync': 'sync'
};

// The part of Obsidian's hotkey manager used to keep custom hotkeys. It is not in the public API, so every method may be missing.
interface HotkeyManager {
    getHotkeys?(id: string): Hotkey[] | undefined;
    setHotkeys?(id: string, hotkeys: Hotkey[]): void;
    removeHotkeys?(id: string): void;
    save?(): Promise<void>;
}

// The folders of the vault, as the options of a dropdown.
function folderOptions(app: App): Record<string, string> {
    const options: Record<string, string> = { '/': '/ (Root)' };
    for (const file of app.vault.getAllLoadedFiles()) {
        if (file instanceof TFolder && file.path !== '/') options[file.path] = file.path;
    }
    return options;
}

export default class SimpleMergePlugin extends Plugin {
    declare settings: SimpleMergeSettings;

    async onload() {
        await this.loadSettings();

        // 1. Command: Complete Merge from active file
        this.addCommand({
            id: 'merge-active-file',
            name: 'Merge linked notes from this file (Index)',
            checkCallback: (checking: boolean) => {
                const activeFile = this.app.workspace.getActiveFile();
                if (activeFile) {
                    if (!checking) {
                        new MergeModal(this.app, this, undefined, activeFile.basename).open();
                    }
                    return true;
                }
                return false;
            }
        });

        // 2. Command: Merge from text selection
        this.addCommand({
            id: 'merge-selected-links',
            name: 'Merge only linked notes in selection',
            editorCheckCallback: (checking: boolean, editor: Editor) => {
                const selection = editor.getSelection();
                if (selection && selection.trim().length > 0) {
                    if (!checking) {
                        const regex = /\[\[([^\]]+)\]\]/;
                        const match = regex.exec(selection);
                        let defaultName = "Merged_Selection";
                        if (match) {
                            defaultName = match[1].split('|')[0].split('#')[0].split('/').pop() || defaultName;
                        }
                        new MergeModal(this.app, this, selection, defaultName).open();
                    }
                    return true;
                }
                return false;
            }
        });

        // 3. Command: Live Update (Sync Mode)
        this.addCommand({
            id: 'sync',
            name: 'Update this merged file (Sync Mode)',
            checkCallback: (checking: boolean) => {
                const activeFile = this.app.workspace.getActiveFile();
                if (activeFile) {
                    const cache = this.app.metadataCache.getFileCache(activeFile);
                    if (cache?.frontmatter && cache.frontmatter['simple-merge-source']) {
                        if (!checking) {
                            const source = cache.frontmatter['simple-merge-source'] as string;
                            const selection = cache.frontmatter['simple-merge-selection'] as string | undefined;
                            void this.runSync(activeFile, source, false, selection);
                        }
                        return true;
                    }
                }
                return false;
            }
        });

        // 4. EVENT: Auto-update on file open
        this.registerEvent(
            this.app.workspace.on('file-open', (file) => {
                if (file && this.settings.enableSyncMode && this.settings.enableAutoSync) {
                    const cache = this.app.metadataCache.getFileCache(file);
                    if (cache?.frontmatter && cache.frontmatter['simple-merge-source']) {
                        const source = cache.frontmatter['simple-merge-source'] as string;
                        const selection = cache.frontmatter['simple-merge-selection'] as string | undefined;
                        void this.runSync(file, source, true, selection);
                    }
                }
            })
        );

        this.addSettingTab(new SimpleMergeSettingTab(this.app, this));

        this.app.workspace.onLayoutReady(() => {
            this.keepCustomHotkeys().catch((error) => console.error('SimpleMerge: could not move the custom hotkeys', error));
        });
    }

    /**
     * Moves the hotkeys the user chose for the old command IDs to the new ones
     */
    private async keepCustomHotkeys() {
        const manager = (this.app as App & { hotkeyManager?: HotkeyManager }).hotkeyManager;
        if (!manager?.getHotkeys || !manager.setHotkeys || !manager.removeHotkeys || !manager.save) return;

        let changed = false;
        for (const [oldId, newId] of Object.entries(RENAMED_COMMANDS)) {
            const oldCommand = `${this.manifest.id}:${oldId}`;
            const newCommand = `${this.manifest.id}:${newId}`;
            const hotkeys = manager.getHotkeys(oldCommand);
            if (!hotkeys) continue;
            if (!manager.getHotkeys(newCommand)) manager.setHotkeys(newCommand, hotkeys);
            manager.removeHotkeys(oldCommand);
            changed = true;
        }
        if (changed) await manager.save();
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<SimpleMergeSettings> | null);
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    /**
     * Generates the separator string based on settings
     */
    private generateSeparator(): string {
        const amount = Math.max(1, this.settings.separatorAmount);
        let sep = "";
        
        switch (this.settings.separatorType) {
            case 'hr':
                sep = "\n\n---\n\n";
                return sep.repeat(amount);
            case 'pagebreak':
                sep = '\n\n<div style="page-break-after: always;"></div>\n\n';
                return sep.repeat(amount);
            case 'custom':
                sep = `\n\n${this.settings.customSeparator}\n\n`;
                return sep.repeat(amount);
            case 'space':
            default:
                return "\n".repeat(amount + 1);
        }
    }

    /**
     * Triggers the Sync process
     */
    async runSync(mergedFile: TFile, sourcePath: string, silent: boolean = false, selectionText?: string) {
        const sourceFile = this.app.vault.getAbstractFileByPath(sourcePath);
        if (!sourceFile || !(sourceFile instanceof TFile)) {
            if (!silent) new Notice(`Cannot find the original Index file (${sourcePath}). It might have been moved or renamed.`);
            return;
        }
        
        if (!silent) new Notice("Updating merged file...");
        await this.executeMerge(mergedFile.basename, mergedFile.parent?.path || '/', selectionText, sourceFile, mergedFile.path, silent);
    }

    /**
     * Core functionality: Executes the merge process
     */
    async executeMerge(targetFileName: string, targetFolderPath: string, selectionText?: string, syncSourceFile?: TFile, syncExactPath?: string, silent: boolean = false) {
        const activeFile = syncSourceFile || this.app.workspace.getActiveFile();
        if (!activeFile) {
            new Notice("No active Index file found.");
            return;
        }

        let linkPaths: string[] = [];

        if (selectionText) {
            const regex = /\[\[([^\]]+)\]\]/g;
            let match;
            while ((match = regex.exec(selectionText)) !== null) {
                linkPaths.push(match[1].split('|')[0].split('#')[0]);
            }
        } else {
            const fileCache = this.app.metadataCache.getFileCache(activeFile);
            const links = [...(fileCache?.links || []), ...(fileCache?.embeds || [])];
            linkPaths = links.map(l => l.link.split('|')[0].split('#')[0]);
        }

        if (linkPaths.length === 0) {
            new Notice(selectionText ? "No links found in the selected text." : "No links found in the active Index note.");
            return;
        }

        const validNotes: { file: TFile, content: string }[] = [];
        const noteMappings = new Map<string, string>();
        const yamlRegex = /^---[\s\S]*?\n---(?:\r?\n|$)/;

        // Step 1: Extract clean child notes from YAML and map H1
        for (const linkPath of linkPaths) {
            const linkedFile = this.app.metadataCache.getFirstLinkpathDest(linkPath, activeFile.path);

            if (!linkedFile) continue;
            if (linkedFile.extension !== 'md') continue;
            if (noteMappings.has(linkedFile.basename)) continue;

            const content = await this.app.vault.read(linkedFile);
            const contentWithoutYaml = content.replace(yamlRegex, '').replace(/^\s+/, '');
            
            const h1Regex = /^#\s+(.*)/;
            const match = contentWithoutYaml.match(h1Regex);

            if (match) {
                validNotes.push({ file: linkedFile, content: contentWithoutYaml });
                noteMappings.set(linkedFile.basename, match[1].trim());
            } else {
                validNotes.push({ file: linkedFile, content: contentWithoutYaml });
                noteMappings.set(linkedFile.basename, "");
            }
        }

        if (validNotes.length === 0) {
            new Notice("No valid linked notes found. Operation cancelled.");
            return;
        }

        // Step 2: Index Processing
        let indexContent = "";
        let indexH1Text = activeFile.basename;
        let yamlString = "";

        if (selectionText) {
            indexContent = selectionText;
            const h1Match = indexContent.match(/^#\s+(.*)/);
            if (h1Match) {
                indexH1Text = h1Match[1].trim();
            } else {
                indexContent = `# ${targetFileName}\n\n` + indexContent;
                indexH1Text = targetFileName;
            }
            
            if (this.settings.enableSyncMode) {
                const escapedSelection = JSON.stringify(selectionText);
                yamlString = `---\nsimple-merge-source: "${activeFile.path}"\nsimple-merge-selection: ${escapedSelection}\n---\n`;
            }
            
        } else {
            const fullIndex = await this.app.vault.read(activeFile);
            const yamlMatch = fullIndex.match(yamlRegex);
            yamlString = yamlMatch ? yamlMatch[0] : '';
            
            let indexContentWithoutYaml = fullIndex.replace(yamlRegex, '').replace(/^\s+/, '');
            const h1Match = indexContentWithoutYaml.match(/^#\s+(.*)/);
            
            if (h1Match) {
                indexH1Text = h1Match[1].trim();
                indexContent = indexContentWithoutYaml;
            } else {
                indexContent = `# ${activeFile.basename}\n\n` + indexContentWithoutYaml;
            }

            if (this.settings.enableSyncMode) {
                if (yamlString) {
                    if (!yamlString.includes('simple-merge-source:')) {
                        yamlString = yamlString.replace(/---\s*$/, `simple-merge-source: "${activeFile.path}"\n---\n`);
                    }
                } else {
                    yamlString = `---\nsimple-merge-source: "${activeFile.path}"\n---\n`;
                }
            }
        }

        noteMappings.set(activeFile.basename, indexH1Text);
        indexContent = this.replaceInternalLinks(indexContent, noteMappings);

        const separator = this.generateSeparator();
        let finalOutput = yamlString + indexContent.trim() + separator;

        // Step 3: Final assembly with separators
        for (let i = 0; i < validNotes.length; i++) {
            let processedContent = validNotes[i].content;
            processedContent = this.replaceInternalLinks(processedContent, noteMappings);
            
            finalOutput += processedContent.trim();
            
            if (i < validNotes.length - 1) {
                finalOutput += separator;
            }
        }

        finalOutput += "\n"; 

        let finalPath = syncExactPath || `${targetFolderPath}/${this.settings.fileNamePrefix}${targetFileName}.md`.replace(/\/+/g, '/');
        const existingFile = this.app.vault.getAbstractFileByPath(finalPath);

        try {
            if (existingFile instanceof TFile) {
                await this.app.vault.modify(existingFile, finalOutput);
                if (!silent) new Notice(syncExactPath ? `Sync complete!` : `Merge complete! File overwritten.`);
            } else {
                await this.app.vault.create(finalPath, finalOutput);
                if (!silent) new Notice(`Merge completed successfully!`);
            }
        } catch (error) {
            console.error(error);
            if (!silent) new Notice("Error saving file. Check the console.");
        }
    }

    private replaceInternalLinks(text: string, mappings: Map<string, string>): string {
        const linkRegex = /!?\[\[([^\]]+)\]\]/g;
        return text.replace(linkRegex, (match: string, innerContent: string) => {
            const parts = innerContent.split('|');
            const linkTarget = parts[0];
            const alias = parts.length > 1 ? parts.slice(1).join('|') : null;

            const pathWithoutAnchor = linkTarget.split('#')[0];
            const originalAnchor = linkTarget.includes('#') ? linkTarget.substring(linkTarget.indexOf('#') + 1) : '';
            const linkBasename = pathWithoutAnchor.split('/').pop() || pathWithoutAnchor;

            if (mappings.has(linkBasename)) {
                const mappedHeading = mappings.get(linkBasename);
                if (mappedHeading) {
                    const targetHeading = originalAnchor ? originalAnchor : mappedHeading;
                    const displayAlias = alias ? alias : linkBasename;
                    return `[[#${targetHeading}|${displayAlias}]]`;
                } else {
                    return `[[${innerContent}]]`;
                }
            }
            return match; 
        });
    }
}

class MergeModal extends Modal {
    plugin: SimpleMergePlugin;
    fileName: string;
    selectedFolder: string;
    selectionText?: string;
    defaultFileName: string;

    constructor(app: App, plugin: SimpleMergePlugin, selectionText?: string, defaultFileName?: string) {
        super(app);
        this.plugin = plugin;
        this.fileName = "";
        this.selectedFolder = plugin.settings.defaultDestinationFolder;
        this.selectionText = selectionText;
        this.defaultFileName = defaultFileName || "Merged_Document"; 
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl("h2", { text: this.selectionText ? "Merge Selection" : "Complete Merge" });

        new Setting(contentEl)
            .setName("Merged file name")
            .setDesc(`Leave empty to use: ${this.defaultFileName}`)
            .addText(text => text
                .setPlaceholder(this.defaultFileName)
                .onChange(value => {
                    this.fileName = value;
                }));

        new Setting(contentEl)
            .setName("Destination folder")
            .addDropdown(dropdown => {
                dropdown.addOptions(folderOptions(this.app));
                dropdown.setValue(this.selectedFolder);
                dropdown.onChange(value => {
                    this.selectedFolder = value;
                });
            });

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText("Start Merge")
                .setCta()
                .onClick(() => {
                    const finalName = this.fileName.trim() !== "" ? this.fileName.trim() : this.defaultFileName;
                    void this.plugin.executeMerge(finalName, this.selectedFolder, this.selectionText);
                    this.close();
                }));
    }

    onClose() {
        this.contentEl.empty();
    }
}

class SimpleMergeSettingTab extends PluginSettingTab {
    plugin: SimpleMergePlugin;

    constructor(app: App, plugin: SimpleMergePlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    // Obsidian 1.13 and later: the settings are described here, so that they also appear in the settings search.
    getSettingDefinitions(): SettingDefinitionItem[] {
        return [
            {
                name: 'Default destination folder',
                control: { type: 'dropdown', key: 'defaultDestinationFolder', options: folderOptions(this.app) }
            },
            {
                name: 'File name prefix',
                desc: 'Text automatically added before the chosen file name',
                control: { type: 'text', key: 'fileNamePrefix', placeholder: 'Merged_' }
            },
            {
                type: 'group',
                heading: 'Formatting and Separators',
                items: [
                    {
                        name: 'Separator Type',
                        desc: 'What to insert between merged notes',
                        control: {
                            type: 'dropdown',
                            key: 'separatorType',
                            options: {
                                space: 'Empty spaces',
                                hr: 'Horizontal rule (---)',
                                pagebreak: 'Page break (PDF)',
                                custom: 'Custom HTML/Markdown'
                            }
                        }
                    },
                    {
                        name: 'Separator Amount',
                        desc: 'How many separator elements to insert (e.g. 2 empty lines, 1 horizontal rule, etc.)',
                        control: { type: 'number', key: 'separatorAmount', min: 1, step: 1 }
                    },
                    {
                        name: 'Custom Separator',
                        desc: 'Type the text or HTML code to use as a divider',
                        visible: () => this.plugin.settings.separatorType === 'custom',
                        control: { type: 'text', key: 'customSeparator' }
                    }
                ]
            },
            {
                type: 'group',
                heading: 'Advanced Features',
                items: [
                    {
                        name: 'Synchronization Mode (Sync Mode)',
                        desc: 'Saves metadata in the merged file. Allows updating it automatically in the future by pressing the dedicated command, without having to export from scratch.',
                        control: { type: 'toggle', key: 'enableSyncMode' }
                    },
                    {
                        name: 'Auto-Update on Open',
                        desc: 'If enabled, the merged file will silently update itself every time you click to open or view it.',
                        visible: () => this.plugin.settings.enableSyncMode,
                        control: { type: 'toggle', key: 'enableAutoSync' }
                    }
                ]
            }
        ];
    }

    // Older versions of Obsidian.
    display(): void {
        this.renderSettings();
    }

    private renderSettings(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName('Default destination folder')
            .addDropdown(dropdown => {
                dropdown.addOptions(folderOptions(this.app));
                dropdown.setValue(this.plugin.settings.defaultDestinationFolder);
                dropdown.onChange(async (value) => {
                    this.plugin.settings.defaultDestinationFolder = value;
                    await this.plugin.saveSettings();
                });
            });

        new Setting(containerEl)
            .setName('File name prefix')
            .setDesc('Text automatically added before the chosen file name')
            .addText(text => text
                .setPlaceholder('Merged_')
                .setValue(this.plugin.settings.fileNamePrefix)
                .onChange(async (value) => {
                    this.plugin.settings.fileNamePrefix = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl).setName('Formatting and Separators').setHeading();

        new Setting(containerEl)
            .setName('Separator Type')
            .setDesc('What to insert between merged notes')
            .addDropdown(dropdown => {
                dropdown.addOption('space', 'Empty spaces');
                dropdown.addOption('hr', 'Horizontal rule (---)');
                dropdown.addOption('pagebreak', 'Page break (PDF)');
                dropdown.addOption('custom', 'Custom HTML/Markdown');
                dropdown.setValue(this.plugin.settings.separatorType);
                dropdown.onChange(async (value) => {
                    this.plugin.settings.separatorType = value as SimpleMergeSettings['separatorType'];
                    await this.plugin.saveSettings();
                    this.renderSettings();
                });
            });

        new Setting(containerEl)
            .setName('Separator Amount')
            .setDesc('How many separator elements to insert (e.g. 2 empty lines, 1 horizontal rule, etc.)')
            .addText(text => text
                .setValue(this.plugin.settings.separatorAmount.toString())
                .onChange(async (value) => {
                    const num = parseInt(value);
                    if (!isNaN(num) && num > 0) {
                        this.plugin.settings.separatorAmount = num;
                        await this.plugin.saveSettings();
                    }
                }));

        if (this.plugin.settings.separatorType === 'custom') {
            new Setting(containerEl)
                .setName('Custom Separator')
                .setDesc('Type the text or HTML code to use as a divider')
                .addText(text => text
                    .setValue(this.plugin.settings.customSeparator)
                    .onChange(async (value) => {
                        this.plugin.settings.customSeparator = value;
                        await this.plugin.saveSettings();
                    }));
        }

        new Setting(containerEl).setName('Advanced Features').setHeading();

        new Setting(containerEl)
            .setName('Synchronization Mode (Sync Mode)')
            .setDesc('Saves metadata in the merged file. Allows updating it automatically in the future by pressing the dedicated command, without having to export from scratch.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableSyncMode)
                .onChange(async (value) => {
                    this.plugin.settings.enableSyncMode = value;
                    await this.plugin.saveSettings();
                    this.renderSettings();
                }));

        if (this.plugin.settings.enableSyncMode) {
            new Setting(containerEl)
                .setName('Auto-Update on Open')
                .setDesc('If enabled, the merged file will silently update itself every time you click to open or view it.')
                .addToggle(toggle => toggle
                    .setValue(this.plugin.settings.enableAutoSync)
                    .onChange(async (value) => {
                        this.plugin.settings.enableAutoSync = value;
                        await this.plugin.saveSettings();
                    }));
        }
    }
}