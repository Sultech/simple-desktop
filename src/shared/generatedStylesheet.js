// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

// A stylesheet the extension writes into its folder of the runtime directory
// and loads on the theme of the stage while it has rules. Shell only.
export class GeneratedStylesheet {
    constructor(name) {
        // The directory of the extension is three levels up.
        const uuid = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_parent().get_basename();
        this._file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_runtime_dir(), uuid, name]));
        this._css = '';
        this._theme = null;
    }

    // The rules loaded now, or an empty string.
    get css() {
        return this._css;
    }

    // The theme the rules are loaded on, or null.
    get theme() {
        return this._theme;
    }

    // Loads css in place of the rules before; an empty string unloads them.
    update(css) {
        if (css === this._css)
            return;

        this.unload();
        this._css = css;
        if (!css)
            return;

        try {
            this._file.get_parent().make_directory_with_parents(null);
        } catch (error) {
            if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw error;
        }
        this._file.replace_contents(new TextEncoder().encode(css), null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        this._theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        this._theme.load_stylesheet(this._file);
    }

    // Forgets the theme the rules were loaded on; the next update loads
    // them on the theme of the stage, after unloading the copy Shell's
    // loadTheme put there.
    forget() {
        this._css = '';
        this._theme = null;
    }

    unload() {
        this._css = '';
        // Shell's loadTheme (on a change of the colour scheme or of the
        // Shell theme) copies the custom stylesheets into the new theme,
        // read from their files then: unload the copy on the theme of the
        // stage too, or its rules stay. Unloading a file a theme does not
        // hold does nothing.
        const current = St.ThemeContext.get_for_stage(global.stage).get_theme();
        for (const theme of new Set([this._theme, current]))
            theme?.unload_stylesheet(this._file);
        if (!this._theme)
            return;

        this._theme = null;
        try {
            this._file.delete(null);
        } catch (error) {
            if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                logError(error, `Simple Taskbar: could not remove ${this._file.get_basename()}`);
        }
    }
}
