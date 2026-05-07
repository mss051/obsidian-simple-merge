"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
const obsidian_1 = require("obsidian");
const DEFAULT_SETTINGS = {
    defaultDestinationFolder: '/',
    fileNamePrefix: 'Merged_',
    separatorType: 'space',
    separatorAmount: 1,
    customSeparator: '***',
    enableSyncMode: true,
    enableAutoSync: false
};
class SimpleMergePlugin extends obsidian_1.Plugin {
    onload() {
        return __awaiter(this, void 0, void 0, function* () {
            yield this.loadSettings();
            // 1. Command: Complete Merge from active file
            this.addCommand({
                id: 'simple-merge-active-file',
                name: 'Merge linked notes from this file (Index)',
                checkCallback: (checking) => {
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
                id: 'simple-merge-selected-links',
                name: 'Merge only linked notes in selection',
                editorCheckCallback: (checking, editor) => {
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
                id: 'simple-merge-sync',
                name: 'Update this merged file (Sync Mode)',
                checkCallback: (checking) => {
                    const activeFile = this.app.workspace.getActiveFile();
                    if (activeFile) {
                        const cache = this.app.metadataCache.getFileCache(activeFile);
                        if ((cache === null || cache === void 0 ? void 0 : cache.frontmatter) && cache.frontmatter['simple-merge-source']) {
                            if (!checking) {
                                const source = cache.frontmatter['simple-merge-source'];
                                const selection = cache.frontmatter['simple-merge-selection'];
                                this.runSync(activeFile, source, false, selection);
                            }
                            return true;
                        }
                    }
                    return false;
                }
            });
            // 4. EVENT: Auto-update on file open
            this.registerEvent(this.app.workspace.on('file-open', (file) => {
                if (file && this.settings.enableSyncMode && this.settings.enableAutoSync) {
                    const cache = this.app.metadataCache.getFileCache(file);
                    if ((cache === null || cache === void 0 ? void 0 : cache.frontmatter) && cache.frontmatter['simple-merge-source']) {
                        const source = cache.frontmatter['simple-merge-source'];
                        const selection = cache.frontmatter['simple-merge-selection'];
                        this.runSync(file, source, true, selection);
                    }
                }
            }));
            this.addSettingTab(new SimpleMergeSettingTab(this.app, this));
        });
    }
    loadSettings() {
        return __awaiter(this, void 0, void 0, function* () {
            this.settings = Object.assign({}, DEFAULT_SETTINGS, yield this.loadData());
        });
    }
    saveSettings() {
        return __awaiter(this, void 0, void 0, function* () {
            yield this.saveData(this.settings);
        });
    }
    /**
     * Generates the separator string based on settings
     */
    generateSeparator() {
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
    runSync(mergedFile_1, sourcePath_1) {
        return __awaiter(this, arguments, void 0, function* (mergedFile, sourcePath, silent = false, selectionText) {
            var _a;
            const sourceFile = this.app.vault.getAbstractFileByPath(sourcePath);
            if (!sourceFile || !(sourceFile instanceof obsidian_1.TFile)) {
                if (!silent)
                    new obsidian_1.Notice(`Cannot find the original Index file (${sourcePath}). It might have been moved or renamed.`);
                return;
            }
            if (!silent)
                new obsidian_1.Notice("Updating merged file...");
            yield this.executeMerge(mergedFile.basename, ((_a = mergedFile.parent) === null || _a === void 0 ? void 0 : _a.path) || '/', selectionText, sourceFile, mergedFile.path, silent);
        });
    }
    /**
     * Core functionality: Executes the merge process
     */
    executeMerge(targetFileName_1, targetFolderPath_1, selectionText_1, syncSourceFile_1, syncExactPath_1) {
        return __awaiter(this, arguments, void 0, function* (targetFileName, targetFolderPath, selectionText, syncSourceFile, syncExactPath, silent = false) {
            const activeFile = syncSourceFile || this.app.workspace.getActiveFile();
            if (!activeFile) {
                new obsidian_1.Notice("No active Index file found.");
                return;
            }
            let linkPaths = [];
            if (selectionText) {
                const regex = /\[\[([^\]]+)\]\]/g;
                let match;
                while ((match = regex.exec(selectionText)) !== null) {
                    linkPaths.push(match[1].split('|')[0].split('#')[0]);
                }
            }
            else {
                const fileCache = this.app.metadataCache.getFileCache(activeFile);
                const links = [...((fileCache === null || fileCache === void 0 ? void 0 : fileCache.links) || []), ...((fileCache === null || fileCache === void 0 ? void 0 : fileCache.embeds) || [])];
                linkPaths = links.map(l => l.link.split('|')[0].split('#')[0]);
            }
            if (linkPaths.length === 0) {
                new obsidian_1.Notice(selectionText ? "No links found in the selected text." : "No links found in the active Index note.");
                return;
            }
            const validNotes = [];
            const noteMappings = new Map();
            const yamlRegex = /^---[\s\S]*?\n---(?:\r?\n|$)/;
            // Step 1: Extract clean child notes from YAML and map H1
            for (const linkPath of linkPaths) {
                const linkedFile = this.app.metadataCache.getFirstLinkpathDest(linkPath, activeFile.path);
                if (!linkedFile)
                    continue;
                if (linkedFile.extension !== 'md')
                    continue;
                if (noteMappings.has(linkedFile.basename))
                    continue;
                const content = yield this.app.vault.read(linkedFile);
                const contentWithoutYaml = content.replace(yamlRegex, '').replace(/^\s+/, '');
                const h1Regex = /^#\s+(.*)/;
                const match = contentWithoutYaml.match(h1Regex);
                if (match) {
                    validNotes.push({ file: linkedFile, content: contentWithoutYaml });
                    noteMappings.set(linkedFile.basename, match[1].trim());
                }
            }
            if (validNotes.length === 0) {
                new obsidian_1.Notice("None of the linked notes contain an H1 heading. Operation cancelled.");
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
                }
                else {
                    indexContent = `# ${targetFileName}\n\n` + indexContent;
                    indexH1Text = targetFileName;
                }
                if (this.settings.enableSyncMode) {
                    const escapedSelection = JSON.stringify(selectionText);
                    yamlString = `---\nsimple-merge-source: "${activeFile.path}"\nsimple-merge-selection: ${escapedSelection}\n---\n`;
                }
            }
            else {
                const fullIndex = yield this.app.vault.read(activeFile);
                const yamlMatch = fullIndex.match(yamlRegex);
                yamlString = yamlMatch ? yamlMatch[0] : '';
                let indexContentWithoutYaml = fullIndex.replace(yamlRegex, '').replace(/^\s+/, '');
                const h1Match = indexContentWithoutYaml.match(/^#\s+(.*)/);
                if (h1Match) {
                    indexH1Text = h1Match[1].trim();
                    indexContent = indexContentWithoutYaml;
                }
                else {
                    indexContent = `# ${activeFile.basename}\n\n` + indexContentWithoutYaml;
                }
                if (this.settings.enableSyncMode) {
                    if (yamlString) {
                        if (!yamlString.includes('simple-merge-source:')) {
                            yamlString = yamlString.replace(/---\s*$/, `simple-merge-source: "${activeFile.path}"\n---\n`);
                        }
                    }
                    else {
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
                if (existingFile instanceof obsidian_1.TFile) {
                    yield this.app.vault.modify(existingFile, finalOutput);
                    if (!silent)
                        new obsidian_1.Notice(syncExactPath ? `Sync complete!` : `Merge complete! File overwritten.`);
                }
                else {
                    yield this.app.vault.create(finalPath, finalOutput);
                    if (!silent)
                        new obsidian_1.Notice(`Merge completed successfully!`);
                }
            }
            catch (error) {
                console.error(error);
                if (!silent)
                    new obsidian_1.Notice("Error saving file. Check the console.");
            }
        });
    }
    replaceInternalLinks(text, mappings) {
        const linkRegex = /\[\[([^\]]+)\]\]/g;
        return text.replace(linkRegex, (match, innerContent) => {
            const parts = innerContent.split('|');
            const linkTarget = parts[0];
            const alias = parts.length > 1 ? parts.slice(1).join('|') : null;
            const pathWithoutAnchor = linkTarget.split('#')[0];
            const originalAnchor = linkTarget.includes('#') ? linkTarget.substring(linkTarget.indexOf('#') + 1) : '';
            const linkBasename = pathWithoutAnchor.split('/').pop() || pathWithoutAnchor;
            if (mappings.has(linkBasename)) {
                const targetHeading = originalAnchor ? originalAnchor : mappings.get(linkBasename);
                const displayAlias = alias ? alias : linkBasename;
                return `[[#${targetHeading}|${displayAlias}]]`;
            }
            return match;
        });
    }
}
exports.default = SimpleMergePlugin;
class MergeModal extends obsidian_1.Modal {
    constructor(app, plugin, selectionText, defaultFileName) {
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
        new obsidian_1.Setting(contentEl)
            .setName("Merged file name")
            .setDesc(`Leave empty to use: ${this.defaultFileName}`)
            .addText(text => text
            .setPlaceholder(this.defaultFileName)
            .onChange(value => {
            this.fileName = value;
        }));
        const folders = this.app.vault.getAllLoadedFiles().filter(f => f instanceof obsidian_1.TFolder);
        const folderOptions = { '/': '/ (Root)' };
        folders.forEach(folder => {
            if (folder.path !== '/')
                folderOptions[folder.path] = folder.path;
        });
        new obsidian_1.Setting(contentEl)
            .setName("Destination folder")
            .addDropdown(dropdown => {
            dropdown.addOptions(folderOptions);
            dropdown.setValue(this.selectedFolder);
            dropdown.onChange(value => {
                this.selectedFolder = value;
            });
        });
        new obsidian_1.Setting(contentEl)
            .addButton(btn => btn
            .setButtonText("Start Merge")
            .setCta()
            .onClick(() => {
            const finalName = this.fileName.trim() !== "" ? this.fileName.trim() : this.defaultFileName;
            this.plugin.executeMerge(finalName, this.selectedFolder, this.selectionText);
            this.close();
        }));
    }
    onClose() {
        this.contentEl.empty();
    }
}
class SimpleMergeSettingTab extends obsidian_1.PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }
    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl('h2', { text: 'SimpleMerge Settings' });
        const folders = this.app.vault.getAllLoadedFiles().filter(f => f instanceof obsidian_1.TFolder);
        const folderOptions = { '/': '/ (Root)' };
        folders.forEach(folder => {
            if (folder.path !== '/')
                folderOptions[folder.path] = folder.path;
        });
        new obsidian_1.Setting(containerEl)
            .setName('Default destination folder')
            .addDropdown(dropdown => {
            dropdown.addOptions(folderOptions);
            dropdown.setValue(this.plugin.settings.defaultDestinationFolder);
            dropdown.onChange((value) => __awaiter(this, void 0, void 0, function* () {
                this.plugin.settings.defaultDestinationFolder = value;
                yield this.plugin.saveSettings();
            }));
        });
        new obsidian_1.Setting(containerEl)
            .setName('File name prefix')
            .setDesc('Text automatically added before the chosen file name')
            .addText(text => text
            .setPlaceholder('Merged_')
            .setValue(this.plugin.settings.fileNamePrefix)
            .onChange((value) => __awaiter(this, void 0, void 0, function* () {
            this.plugin.settings.fileNamePrefix = value;
            yield this.plugin.saveSettings();
        })));
        containerEl.createEl('h3', { text: 'Formatting and Separators' });
        new obsidian_1.Setting(containerEl)
            .setName('Separator Type')
            .setDesc('What to insert between merged notes')
            .addDropdown(dropdown => {
            dropdown.addOption('space', 'Empty spaces');
            dropdown.addOption('hr', 'Horizontal rule (---)');
            dropdown.addOption('pagebreak', 'Page break (PDF)');
            dropdown.addOption('custom', 'Custom HTML/Markdown');
            dropdown.setValue(this.plugin.settings.separatorType);
            dropdown.onChange((value) => __awaiter(this, void 0, void 0, function* () {
                this.plugin.settings.separatorType = value;
                yield this.plugin.saveSettings();
                this.display();
            }));
        });
        new obsidian_1.Setting(containerEl)
            .setName('Separator Amount')
            .setDesc('How many separator elements to insert (e.g. 2 empty lines, 1 horizontal rule, etc.)')
            .addText(text => text
            .setValue(this.plugin.settings.separatorAmount.toString())
            .onChange((value) => __awaiter(this, void 0, void 0, function* () {
            const num = parseInt(value);
            if (!isNaN(num) && num > 0) {
                this.plugin.settings.separatorAmount = num;
                yield this.plugin.saveSettings();
            }
        })));
        if (this.plugin.settings.separatorType === 'custom') {
            new obsidian_1.Setting(containerEl)
                .setName('Custom Separator')
                .setDesc('Type the text or HTML code to use as a divider')
                .addText(text => text
                .setValue(this.plugin.settings.customSeparator)
                .onChange((value) => __awaiter(this, void 0, void 0, function* () {
                this.plugin.settings.customSeparator = value;
                yield this.plugin.saveSettings();
            })));
        }
        containerEl.createEl('h3', { text: 'Advanced Features' });
        new obsidian_1.Setting(containerEl)
            .setName('Synchronization Mode (Sync Mode)')
            .setDesc('Saves metadata in the merged file. Allows updating it automatically in the future by pressing the dedicated command, without having to export from scratch.')
            .addToggle(toggle => toggle
            .setValue(this.plugin.settings.enableSyncMode)
            .onChange((value) => __awaiter(this, void 0, void 0, function* () {
            this.plugin.settings.enableSyncMode = value;
            yield this.plugin.saveSettings();
            this.display();
        })));
        if (this.plugin.settings.enableSyncMode) {
            new obsidian_1.Setting(containerEl)
                .setName('Auto-Update on Open')
                .setDesc('If enabled, the merged file will silently update itself every time you click to open or view it.')
                .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableAutoSync)
                .onChange((value) => __awaiter(this, void 0, void 0, function* () {
                this.plugin.settings.enableAutoSync = value;
                yield this.plugin.saveSettings();
            })));
        }
    }
}
