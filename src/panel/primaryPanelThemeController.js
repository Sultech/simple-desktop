// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    BLUR_MY_SHELL_PANEL_CONTRASTED,
    BLUR_MY_SHELL_PANEL_DARK,
    BLUR_MY_SHELL_PANEL_LIGHT,
    BLUR_MY_SHELL_PANEL_TRANSPARENT,
    BLUR_MY_SHELL_PIPELINE_KEYS,
    BLUR_MY_SHELL_UUID,
    blurMyShellHasKey,
    blurMyShellPanelStyle,
    getBlurMyShellChildSettings,
    getBlurMyShellSettings,
} from '../shared/blurMyShellUtils.js';
import {
    blurMyShellTintsWithPipelines,
    getPanelBlur,
    panelBlurIsActive,
    refreshPanelBlurVisibility,
    restorePanelBlurPipeline,
    syncPanelBlurCornerRadius,
} from '../integration/blurMyShellRuntime.js';
import {PANEL_BLUR_CLASSES, PANEL_EDGE_CLASSES} from './panelStyleClasses.js';
import {panelPosition} from '../shared/panelPositionUtils.js';
import {panelSurfaceStyle} from './panelBackgroundStyle.js';
import {connectPanelAppearanceSignals} from './panelSettingsSignals.js';
import {taskbarGeometryEnabled} from '../shared/panelModeSettings.js';
import {floatingPanelCornerRadius} from './panelGeometry.js';
import {removeStyleClasses, setStyleClass} from '../shared/styleUtils.js';
import {
    DARK_ON_LIGHT_CLASS,
    OVERVIEW_CLASS,
    panelIsDarkOnLight,
    shellMenusUseLightTheme,
} from '../themeUtils.js';

const BLUR_MY_SHELL_PANEL_KEYS = [
    'blur',
    'override-background',
    'override-background-dynamically',
    'override-background-dynamically-mode',
    'style-panel',
    'contrast-panel',
    ...BLUR_MY_SHELL_PIPELINE_KEYS,
    'gradient-panel',
    'corner-radius',
    'rounded-corners',
];
const BORDER_DISABLED_CLASS =
    'simple-taskbar-border-disabled';
const XP_PANEL_CLASS =
    'simple-taskbar-windows-xp-theme';
const WINDOWS_10_PANEL_CLASS =
    'simple-taskbar-windows-10-theme';
const SUBTLE_SCREEN_INDICATORS_CLASS =
    'simple-taskbar-subtle-screen-indicators';
const PANEL_CLASSES = [
    'simple-taskbar-panel',
    'simple-taskbar-floating',
    'simple-taskbar-theme-light',
    'simple-taskbar-theme-dark',
    DARK_ON_LIGHT_CLASS,
    OVERVIEW_CLASS,
    ...PANEL_EDGE_CLASSES,
    ...PANEL_BLUR_CLASSES,
    BORDER_DISABLED_CLASS,
    XP_PANEL_CLASS,
    WINDOWS_10_PANEL_CLASS,
    SUBTLE_SCREEN_INDICATORS_CLASS,
];

export class PrimaryPanelThemeController {
    constructor(settings, oldPanelStyle, getPanelGeometry, getPanelEdgeGap) {
        this._settings = settings;
        this._oldPanelStyle = oldPanelStyle;
        this._getPanelGeometry = getPanelGeometry;
        this._getPanelEdgeGap = getPanelEdgeGap;
        this._blurMyShellPanelSettings = null;
        this._transparencyRepairId = 0;
        this._blurMyShellSyncId = 0;
        this._applyingTransparency = false;
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._stSettings = St.Settings.get();
    }

    connectSignals(onWindowsXpThemeChanged) {
        Main.panel.connectObject(
            'notify::style-class', () => this.applyTransparency(),
            'notify::pseudo-class', () => this._syncOverviewClass(),
            'notify::style', () => {
                if (!this._applyingTransparency)
                    this._queueTransparencyRepair();
            },
            this
        );
        Main.extensionManager.connectObject(
            'extension-state-changed',
            (_manager, extension) => {
                if (extension.uuid === BLUR_MY_SHELL_UUID)
                    this.queueBlurMyShellSync();
            },
            this
        );
        const panelSettings = getBlurMyShellChildSettings(
            getBlurMyShellSettings(),
            'panel'
        );
        this._blurMyShellPanelSettings = panelSettings;
        for (const key of BLUR_MY_SHELL_PANEL_KEYS) {
            if (!blurMyShellHasKey(panelSettings, key))
                continue;

            panelSettings.connectObject(
                `changed::${key}`, () => this.queueBlurMyShellSync(),
                this
            );
        }
        connectPanelAppearanceSignals({
            settings: this._settings,
            owner: this,
            cornerRadiusKey: 'taskbar-corner-radius',
            onBackgroundChanged: () => this.applyTransparency(),
            onBorderChanged: () => {
                this.syncBorder();
                this.applyTransparency();
            },
            onThemeChanged: () => this.applyTheme(),
        });
        this._settings.connectObject(
            'changed::windows-xp-theme-enabled', () => {
                this.applyTheme();
                onWindowsXpThemeChanged();
                this.queueBlurMyShellSync();
            },
            'changed::windows-10-theme-enabled', () => this.applyTheme(),
            'changed::subtle-screen-indicators', () => this.applyTheme(),
            this
        );
        this._themeContext.connectObject(
            'changed', () => {
                this.applyTheme();
                this.queueBlurMyShellSync();
            },
            this
        );
        this._stSettings.connectObject(
            'notify::color-scheme', () => this.applyTheme(),
            this
        );
    }

    syncEdgeClass() {
        const position = panelPosition(this._settings);
        for (const edge of ['top', 'bottom', 'left', 'right']) {
            Main.panel.remove_style_class_name(
                `simple-taskbar-panel-${edge}`
            );
        }
        Main.panel.add_style_class_name(
            `simple-taskbar-panel-${position}`
        );
    }

    syncBorder() {
        if (this._panelBorderEnabled())
            Main.panel.remove_style_class_name(BORDER_DISABLED_CLASS);
        else
            Main.panel.add_style_class_name(BORDER_DISABLED_CLASS);
    }

    applyTheme() {
        const light = this._usesLightTheme();
        Main.panel.remove_style_class_name(
            light ? 'simple-taskbar-theme-dark' : 'simple-taskbar-theme-light'
        );
        Main.panel.add_style_class_name(
            light ? 'simple-taskbar-theme-light' : 'simple-taskbar-theme-dark'
        );
        setStyleClass(Main.panel, DARK_ON_LIGHT_CLASS, panelIsDarkOnLight(light));
        this._syncOverviewClass();
        if (this._settings.get_boolean('windows-xp-theme-enabled'))
            Main.panel.add_style_class_name(XP_PANEL_CLASS);
        else
            Main.panel.remove_style_class_name(XP_PANEL_CLASS);
        if (this._settings.get_boolean('windows-10-theme-enabled'))
            Main.panel.add_style_class_name(WINDOWS_10_PANEL_CLASS);
        else
            Main.panel.remove_style_class_name(WINDOWS_10_PANEL_CLASS);
        if (this._settings.get_boolean('subtle-screen-indicators'))
            Main.panel.add_style_class_name(SUBTLE_SCREEN_INDICATORS_CLASS);
        else
            Main.panel.remove_style_class_name(SUBTLE_SCREEN_INDICATORS_CLASS);
        this.syncBorder();
        this.applyTransparency();
    }

    applyTransparency() {
        if (this._applyingTransparency)
            return;

        const floating = taskbarGeometryEnabled(this._settings);
        const monitor = Main.layoutManager.primaryMonitor;
        const radius = floating ? floatingPanelCornerRadius(this._settings, this._getPanelEdgeGap()) : 0;
        if (floating)
            Main.panel.add_style_class_name('simple-taskbar-floating');
        else
            Main.panel.remove_style_class_name('simple-taskbar-floating');
        const windowsXpThemeEnabled = this._settings.get_boolean('windows-xp-theme-enabled');
        this._setPanelStyle(panelSurfaceStyle(Main.panel, this._settings, {
            monitor,
            getGeometry: () => this._getPanelGeometry(monitor),
            dynamic: !windowsXpThemeEnabled && this._settings.get_boolean('transparency-on-unmaximized'),
            light: this._usesLightTheme(),
            borderEnabled: this._panelBorderEnabled(),
            blurActive: !windowsXpThemeEnabled && panelBlurIsActive(Main.panel),
            floating,
            radius,
            baseStyle: this._oldPanelStyle,
        }));
    }

    queueBlurMyShellSync() {
        if (this._blurMyShellSyncId)
            return;

        this._blurMyShellSyncId = GLib.idle_add(
            GLib.PRIORITY_DEFAULT_IDLE,
            () => {
                this._blurMyShellSyncId = 0;
                this._syncBlurMyShell();
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    restore() {
        if (Main.panel.has_style_class_name('simple-taskbar-floating'))
            syncPanelBlurCornerRadius(Main.panel, 0);
        removeStyleClasses(Main.panel, PANEL_CLASSES);
        Main.panel.set_style(this._oldPanelStyle);
        restorePanelBlurPipeline();
    }

    destroy() {
        if (this._transparencyRepairId) {
            GLib.Source.remove(this._transparencyRepairId);
            this._transparencyRepairId = 0;
        }
        if (this._blurMyShellSyncId) {
            GLib.Source.remove(this._blurMyShellSyncId);
            this._blurMyShellSyncId = 0;
        }
        Main.panel.disconnectObject(this);
        Main.extensionManager.disconnectObject(this);
        if (this._blurMyShellPanelSettings)
            this._blurMyShellPanelSettings.disconnectObject(this);
        this._blurMyShellPanelSettings = null;
        this._settings.disconnectObject(this);
        this._themeContext.disconnectObject(this);
        this._stSettings.disconnectObject(this);
        this.restore();
        this._themeContext = null;
        this._stSettings = null;
        this._oldPanelStyle = null;
        this._getPanelGeometry = null;
        this._getPanelEdgeGap = null;
        this._settings = null;
    }

    _syncOverviewClass() {
        setStyleClass(Main.panel, OVERVIEW_CLASS, Main.panel.has_style_pseudo_class('overview'));
    }

    _queueTransparencyRepair() {
        if (this._applyingTransparency || this._transparencyRepairId)
            return;

        this._transparencyRepairId = GLib.idle_add(
            GLib.PRIORITY_DEFAULT_IDLE,
            () => {
                this._transparencyRepairId = 0;
                this.applyTransparency();
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    _syncBlurMyShell() {
        const panelBlur = getPanelBlur();
        if (panelBlur && !Main.overview.visibleTarget)
            refreshPanelBlurVisibility(panelBlur);

        this.applyTheme();
    }

    _blurMyShellPanelStyle() {
        if (this._settings.get_boolean('windows-xp-theme-enabled') ||
            !panelBlurIsActive(Main.panel))
            return null;

        return blurMyShellPanelStyle(blurMyShellTintsWithPipelines());
    }

    _usesLightTheme() {
        const blurStyle = this._blurMyShellPanelStyle();
        if (blurStyle === BLUR_MY_SHELL_PANEL_LIGHT)
            return true;
        if (blurStyle === BLUR_MY_SHELL_PANEL_DARK ||
            blurStyle === BLUR_MY_SHELL_PANEL_CONTRASTED)
            return false;
        if (blurStyle !== null && blurStyle !== BLUR_MY_SHELL_PANEL_TRANSPARENT)
            return shellMenusUseLightTheme();

        if (!this._settings.get_boolean('panel-theme-follow-system'))
            return this._settings.get_string('panel-theme') === 'light';

        return shellMenusUseLightTheme();
    }

    _panelBorderEnabled() {
        const key = this._usesLightTheme()
            ? 'panel-border-light-enabled'
            : 'panel-border-enabled';
        return this._settings.get_boolean(key);
    }

    _setPanelStyle(style) {
        this._applyingTransparency = true;
        Main.panel.set_style(style);
        this._applyingTransparency = false;
    }
}
