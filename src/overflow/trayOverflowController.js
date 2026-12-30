// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {panelIsVertical, panelPosition} from '../shared/panelPositionUtils.js';
import {panelArrowSide, syncMenuArrowSide} from '../panel/panelMenuPositioner.js';
import {
    closePopupMenu,
    openPanelPopupMenu,
    openPopupMenu,
    togglePopupMenu,
} from '../popupMenuUtils.js';
import {dynamicTaskbarEnabled} from '../shared/panelModeSettings.js';
import {shellMenusUseLightTheme} from '../themeUtils.js';
import {appendStyle, setStylePseudoClass} from '../shared/styleUtils.js';
import {TrayIconNormalizer} from './trayIconNormalizer.js';
import {WindowsXpTrayDrawer} from './windowsXpTrayDrawer.js';

export const TRAY_OVERFLOW_ROLE = 'simple-taskbar-tray-overflow';
const RESCAN_DELAY = 120;
const GRID_MAX_COLUMNS = 5;
const LIGHT_MENU_CLASS = 'simple-taskbar-tray-overflow-light';
const TRAY_INDICATOR_STYLE =
    '-natural-hpadding: 0px; -minimum-hpadding: 0px;';
const SHELL_VERSION = parseInt(Config.PACKAGE_VERSION);
const VISIBLE_ICONS_KEY = 'tray-overflow-visible-icons';
const EXTENSION_ICONS_KEY = 'tray-overflow-extension-icons';
const ICON_ORDER_KEY = 'tray-overflow-icon-order';
const NORMALIZE_ICONS_KEY = 'tray-overflow-normalize-icon-sizes';
const APPINDICATOR_CLASSES = ['IndicatorStatusIcon', 'IndicatorTrayIcon'];
const SNAP_BACK_ANIMATION_TIME = 200;
const ARROW_SPIN_ANIMATION_TIME = 200;

export class TrayOverflowController {
    constructor(settings) {
        this._settings = settings;
        this._outsideClickGesture = null;
        this._menuManager = null;
        this._menu = null;
        this._grid = null;
        this._button = null;
        this._icon = null;
        this._xpDrawer = null;
        this._rescanId = 0;
        this._relayoutId = 0;
        this._menuRaiseId = 0;
        this._activationCloseId = 0;
        this._alignBeforeUpdateId = 0;
        this._menuRaiseIndicator = null;
        this._stashed = new Map();
        this._kept = new Map();
        this._releaseClickIndicators = new Set();
        this._cursorTracker = global.backend.get_cursor_tracker();
        this._press = null;
        this._drag = null;
        this._snapBackClones = new Set();
    }

    enable() {
        this._createButton();
        this._xpDrawer = new WindowsXpTrayDrawer({
            button: this._button,
            isBusy: () => this.menuIsOpen,
        });
        this._menuManager = new PopupMenu.PopupMenuManager(this._button);
        this._overrideOutsideClicks();

        this._menu = new PopupMenu.PopupMenu(
            this._button,
            0.5,
            panelArrowSide(this._settings)
        );
        this._menu.actor.add_style_class_name('panel-menu');
        this._menu.actor.add_style_class_name('simple-taskbar-tray-overflow-menu');

        const section = new PopupMenu.PopupMenuSection();
        this._grid = new St.BoxLayout({
            style_class: 'simple-taskbar-tray-overflow-grid',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        section.actor.add_child(this._grid);
        this._menu.addMenuItem(section);
        this._menu.actor.hide();
        Main.uiGroup.add_child(this._menu.actor);
        this._menuManager.addMenu(this._menu);

        this._menu.connectObject('open-state-changed', (_menu, open) => {
            this._spinArrow(open);
            if (open) {
                this._button.add_style_pseudo_class('active');
                this._syncTheme();
                this._queueMenuArrowAlignment();
            } else {
                this._button.remove_style_pseudo_class('active');
                this._closeStashedMenus();
            }
        }, this);
        this._button.menu.connectObject('open-state-changed', (menu, open) => {
            if (!open)
                return;

            menu.close();
            if (!this._usesXpDrawer())
                openPanelPopupMenu(this._menu, this._button, dynamicTaskbarEnabled(this._settings));
        }, this);
        this._menu.actor.connectObject(
            'captured-event',
            (_actor, event) => this._switchToHoveredPanelMenu(event),
            this
        );
        this._settings.connectObject(
            'changed::tray-overflow-enabled', () => this._sync(),
            `changed::${VISIBLE_ICONS_KEY}`, () => this._sync(),
            `changed::${EXTENSION_ICONS_KEY}`, () => this._sync(),
            `changed::${ICON_ORDER_KEY}`, () => this._relayoutGrid(),
            `changed::${NORMALIZE_ICONS_KEY}`, () => this._syncIconSizes(),
            'changed::windows-xp-theme-enabled',
            () => this._onXpThemeChanged(),
            this
        );
        for (const box of [
            Main.panel._leftBox,
            Main.panel._centerBox,
            Main.panel._rightBox,
        ]) {
            box.connectObject(
                'child-added',
                (_box, container) => this._onPanelChildAdded(container),
                this
            );
        }

        this._syncPanelPosition();
        this._hidePanelTrayIndicators();
        this._syncButtonVisibility(false);
        this._queueRescan();
    }

    destroy() {
        if (this._rescanId) {
            GLib.Source.remove(this._rescanId);
            this._rescanId = 0;
        }
        if (this._relayoutId) {
            GLib.Source.remove(this._relayoutId);
            this._relayoutId = 0;
        }
        if (this._menuRaiseId) {
            GLib.Source.remove(this._menuRaiseId);
            this._menuRaiseId = 0;
        }
        if (this._activationCloseId) {
            GLib.Source.remove(this._activationCloseId);
            this._activationCloseId = 0;
        }
        if (this._alignBeforeUpdateId) {
            global.stage.disconnect(this._alignBeforeUpdateId);
            this._alignBeforeUpdateId = 0;
        }
        this._menuRaiseIndicator = null;
        this._stopPressTracking();
        if (this._drag)
            this._endDrag(null);
        for (const clone of [...this._snapBackClones])
            clone.remove_all_transitions();
        this._menu.disconnectObject(this);
        this._button.menu.disconnectObject(this);
        this._menu.actor.disconnectObject(this);
        this._settings.disconnectObject(this);
        Main.panel._leftBox.disconnectObject(this);
        Main.panel._centerBox.disconnectObject(this);
        Main.panel._rightBox.disconnectObject(this);
        if (this._outsideClickGesture)
            this._outsideClickGesture.disconnectObject(this);
        this._outsideClickGesture = null;

        this._releaseAll();
        this._unwatchAllKept();

        if (this._menu) {
            this._menuManager.removeMenu(this._menu);
            this._menu.destroy();
        }
        this._menu = null;
        this._menuManager = null;
        this._grid = null;
        this._xpDrawer.destroy();
        this._xpDrawer = null;
        this._icon.destroy();

        if (this._button) {
            delete Main.panel.statusArea[TRAY_OVERFLOW_ROLE];
            this._button.destroy();
        }
        this._button = null;
        this._icon = null;
        this._cursorTracker = null;
        this._settings = null;
    }

    get drawerActor() {
        return this._xpDrawer.actor;
    }

    close() {
        closePopupMenu(this._menu, false);
    }

    _switchToHoveredPanelMenu(event) {
        if (event.type() !== Clutter.EventType.MOTION || !this._menu.isOpen ||
            this._settings.get_boolean('panel-menu-click-only'))
            return Clutter.EVENT_PROPAGATE;

        const [x, y] = event.get_coords();
        const target = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        if (!Main.panel.contains(target))
            return Clutter.EVENT_PROPAGATE;

        const buttons = Object.values(Main.panel.statusArea);
        for (let actor = target; actor !== Main.panel; actor = actor.get_parent()) {
            if (!buttons.includes(actor))
                continue;
            if (actor.menu instanceof PopupMenu.PopupMenu) {
                closePopupMenu(this._menu);
                openPopupMenu(actor.menu);
            }
            break;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    get menuIsOpen() {
        if (this._menu.isOpen || this._drag)
            return true;

        return [...this._stashed.values()].some(
            ({indicator}) => indicator.menu.isOpen
        );
    }

    _syncButtonVisibility(visible) {
        this._button.visible = visible;
        this._button.container.visible = visible;
    }

    _syncTheme() {
        this._menu.actor.remove_style_class_name(LIGHT_MENU_CLASS);
        if (shellMenusUseLightTheme())
            this._menu.actor.add_style_class_name(LIGHT_MENU_CLASS);
    }

    _queueMenuArrowAlignment() {
        if (this._alignBeforeUpdateId)
            return;

        this._alignBeforeUpdateId = global.stage.connect('before-update', () => {
            global.stage.disconnect(this._alignBeforeUpdateId);
            this._alignBeforeUpdateId = 0;
            this._alignMenuArrow();
        });
    }

    _alignMenuArrow() {
        const boxPointer = this._menu._boxPointer;
        if (boxPointer._arrowSide !== St.Side.LEFT &&
            boxPointer._arrowSide !== St.Side.RIGHT)
            return;

        const allocation = boxPointer.get_allocation_box();
        const height = allocation.y2 - allocation.y1;
        const [, , , naturalHeight] = boxPointer.get_preferred_size();
        if (height === naturalHeight)
            return;

        const themeNode = boxPointer.get_theme_node();
        const margin = 4 * themeNode.get_length('-arrow-border-radius') +
            themeNode.get_length('-arrow-border-width') +
            themeNode.get_length('-arrow-base');
        const span = naturalHeight - margin;
        if (span <= 0)
            return;

        const alignment = Math.clamp((height - margin) / (2 * span), 0, 1);
        if (alignment === boxPointer._arrowAlignment)
            return;

        boxPointer.setPosition(boxPointer._sourceActor, alignment);
    }

    _syncPanelPosition() {
        syncMenuArrowSide(this._menu, this._settings);
        this._menu._boxPointer.setPosition(this._button, 0.5);
        this._button.remove_all_children();
        if (this._usesXpDrawer()) {
            this._button.add_child(this._xpDrawer.arrowSlot);
            return;
        }

        this._icon.rotation_angle_z = 0;
        this._button.add_child(this._icon);
        const position = panelPosition(this._settings);
        if (position === 'top') {
            this._icon.icon_name = 'pan-down-symbolic';
            this._menu.actor.remove_style_class_name(
                'simple-taskbar-bottom-panel-menu'
            );
        } else if (position === 'bottom') {
            this._icon.icon_name = 'pan-up-symbolic';
            this._menu.actor.add_style_class_name(
                'simple-taskbar-bottom-panel-menu'
            );
        } else {
            this._icon.icon_name = position === 'left'
                ? 'pan-end-symbolic'
                : 'pan-start-symbolic';
            this._menu.actor.remove_style_class_name(
                'simple-taskbar-bottom-panel-menu'
            );
        }
    }

    _usesXpDrawer() {
        return this._settings.get_boolean('windows-xp-theme-enabled');
    }

    _onXpThemeChanged() {
        closePopupMenu(this._menu, false);
        this._xpDrawer.collapse();
        this._releaseAll();
        this._syncPanelPosition();
        this._sync();
    }

    _createButton() {
        this._button = new PanelMenu.Button(0.5, _('Tray icons'), true);
        this._button.add_style_class_name('simple-taskbar-tray-overflow');
        this._icon = new St.Icon({
            icon_name: 'pan-up-symbolic',
            style_class: 'system-status-icon',
        });
        this._icon.set_pivot_point(0.5, 0.5);
        this._button.connect('button-press-event', () => {
            if (this._usesXpDrawer())
                this._xpDrawer.toggle();
            else
                togglePopupMenu(this._menu, this._button, dynamicTaskbarEnabled(this._settings));
            return Clutter.EVENT_STOP;
        });
        Main.panel.addToStatusArea(
            TRAY_OVERFLOW_ROLE,
            this._button,
            0,
            this._settings.get_string('tray-overflow-position')
        );
    }

    _spinArrow(open) {
        this._icon.ease({
            rotation_angle_z: open ? 180 : 0,
            duration: ARROW_SPIN_ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _overrideOutsideClicks() {
        const manager = this._menuManager;
        if (SHELL_VERSION >= 51) {
            const gesture = manager._clickGesture;
            this._outsideClickGesture = gesture;
            gesture.connectObject(
                'may-recognize',
                () => !this._eventInStashedMenu(gesture.get_point_event(0)),
                this
            );
            return;
        }

        const inherited = manager._onCapturedEvent.bind(manager);
        manager._onCapturedEvent = (actor, event) => {
            const type = event.type();
            const isPress = type === Clutter.EventType.BUTTON_PRESS ||
                type === Clutter.EventType.TOUCH_BEGIN;
            if (isPress && this._eventInStashedMenu(event))
                return Clutter.EVENT_PROPAGATE;
            return inherited(actor, event);
        };
    }

    _eventInStashedMenu(event) {
        const target = global.stage.get_event_actor(event);
        if (!target)
            return false;

        for (const {indicator} of this._stashed.values()) {
            const menuActor = indicator.menu.actor;
            if (menuActor === target || menuActor.contains(target))
                return true;
        }
        return false;
    }

    _closeStashedMenus() {
        for (const {indicator} of this._stashed.values())
            closePopupMenu(indicator.menu, false);
    }

    _queueRescan() {
        if (this._rescanId)
            return;

        this._rescanId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            RESCAN_DELAY,
            () => {
                this._rescanId = 0;
                this._sync();
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    _onPanelChildAdded(container) {
        if (!this._settings.get_boolean('tray-overflow-enabled'))
            return;

        for (const [role, indicator] of Object.entries(Main.panel.statusArea)) {
            if (this._isCollectable(role, indicator) &&
                indicator.container === container) {
                if (this._isKept(role, indicator))
                    break;
                // The container belongs to another extension, whose own
                // handlers run from hide(). Ubuntu AppIndicator dereferences
                // a null SettingsManager while it is mid-disable, which would
                // otherwise escape into enable() and skip the controllers
                // built after this one.
                try {
                    container.hide();
                } catch (error) {
                    logError(error, 'Unable to hide tray indicator');
                }
                break;
            }
        }
        this._queueRescan();
    }

    _hidePanelTrayIndicators() {
        for (const box of [
            Main.panel._leftBox,
            Main.panel._centerBox,
            Main.panel._rightBox,
        ]) {
            for (const container of box.get_children())
                this._onPanelChildAdded(container);
        }
    }

    _queueRelayout() {
        if (this._relayoutId) {
            GLib.Source.remove(this._relayoutId);
            this._relayoutId = 0;
        }
        this._relayoutId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._relayoutId = 0;
            this._relayoutGrid();
            return GLib.SOURCE_REMOVE;
        });
    }

    _queueActivationMenuClose() {
        if (this._activationCloseId)
            return;

        this._activationCloseId = GLib.idle_add(
            GLib.PRIORITY_DEFAULT_IDLE,
            () => {
                this._activationCloseId = 0;
                closePopupMenu(this._menu);
                return GLib.SOURCE_REMOVE;
            }
        );
    }

    _indicatorSupportsActivation(indicator) {
        if (!this._isAppIndicator(indicator))
            return false;
        if (indicator.constructor.name !== 'IndicatorStatusIcon')
            return true;
        return indicator._indicator.supportsActivation !== false;
    }

    _handleIndicatorCapturedEvent(role, entry, event) {
        const handled = this._trackPress(role, entry.indicator, event);
        if (event.type() !== Clutter.EventType.BUTTON_PRESS ||
            event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;

        const [x, y] = event.get_coords();
        const time = event.get_time();
        const {doubleClickDistance, doubleClickTime} =
            global.stage.context.get_settings();
        if (time > entry.lastClickTime + doubleClickTime ||
            Math.abs(x - entry.lastClickX) > doubleClickDistance ||
            Math.abs(y - entry.lastClickY) > doubleClickDistance)
            entry.clickCount = 0;

        entry.lastClickTime = time;
        entry.lastClickX = x;
        entry.lastClickY = y;
        entry.clickCount = (entry.clickCount % 2) + 1;

        if (entry.clickCount === 2 &&
            this._indicatorSupportsActivation(entry.indicator))
            this._queueActivationMenuClose();

        return handled;
    }

    _syncIndicatorMenuStacking(indicator, open) {
        if (!open && this._menuRaiseIndicator !== indicator)
            return;

        this._menuRaiseIndicator = null;
        if (!open || indicator.menu.actor.get_parent() !== Main.uiGroup) {
            if (this._menuRaiseId) {
                GLib.Source.remove(this._menuRaiseId);
                this._menuRaiseId = 0;
            }
            return;
        }
        if (this._usesXpDrawer())
            return;

        const [overflowX, overflowY] =
            this._menu.actor.get_transformed_position();
        const [overflowWidth, overflowHeight] =
            this._menu.actor.get_transformed_size();
        const [indicatorX, indicatorY] = indicator.get_transformed_position();
        const [indicatorWidth, indicatorHeight] = indicator.get_transformed_size();
        const sourceAlignment = panelIsVertical(this._settings)
            ? (indicatorY + indicatorHeight / 2 - overflowY) / overflowHeight
            : (indicatorX + indicatorWidth / 2 - overflowX) / overflowWidth;
        indicator.menu._boxPointer.setPosition(this._menu.actor, 0.5);
        indicator.menu.setSourceAlignment(sourceAlignment);

        this._menuRaiseIndicator = indicator;
        if (this._menuRaiseId) {
            GLib.Source.remove(this._menuRaiseId);
            this._menuRaiseId = 0;
        }
        this._menuRaiseId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._menuRaiseId = 0;
            this._menuRaiseIndicator = null;
            Main.uiGroup.set_child_above_sibling(indicator.menu.actor, null);
            return GLib.SOURCE_REMOVE;
        });
    }

    _handleIndicatorMenuCapturedEvent(entry, actor, event) {
        const type = event.type();
        const isPress = type === Clutter.EventType.BUTTON_PRESS ||
            type === Clutter.EventType.TOUCH_BEGIN;
        if (!isPress)
            return Clutter.EVENT_PROPAGATE;

        const target = global.stage.get_event_actor(event);
        if (target && actor.contains(target))
            return Clutter.EVENT_PROPAGATE;

        const sameIndicator = target &&
            (entry.indicator === target || entry.indicator.contains(target));
        if (type === Clutter.EventType.BUTTON_PRESS && sameIndicator &&
            (event.get_button() === Clutter.BUTTON_PRIMARY ||
             event.get_button() === Clutter.BUTTON_SECONDARY))
            return Clutter.EVENT_PROPAGATE;

        closePopupMenu(this._menu);
        return Clutter.EVENT_PROPAGATE;
    }

    _isTrayIndicator(indicator) {
        switch (indicator.constructor.name) {
        case 'IndicatorStatusIcon':
            return Boolean(indicator.icon && indicator.icon._indicator);
        case 'IndicatorTrayIcon':
            return indicator.isReady();
        default:
            return false;
        }
    }

    _isAppIndicator(indicator) {
        return APPINDICATOR_CLASSES.includes(indicator.constructor.name);
    }

    _isCollectable(role, indicator) {
        return this._isTrayIndicator(indicator) || this._isExtensionIndicator(role, indicator);
    }

    _isExtensionIndicator(role, indicator) {
        if (role === TRAY_OVERFLOW_ROLE || !indicator.menu || this._isAppIndicator(indicator))
            return false;

        const {left, center, right} = Main.sessionMode.panel;
        return ![...left, ...center, ...right].includes(role);
    }

    _sync() {
        if (!this._settings.get_boolean('tray-overflow-enabled')) {
            this._releaseAll();
            this._unwatchAllKept();
            this._syncButtonVisibility(false);
            return;
        }

        for (const [role, {indicator}] of [...this._stashed]) {
            if (this._isKept(role, indicator))
                this._release(role);
        }

        const panelBoxes = [
            Main.panel._leftBox,
            Main.panel._centerBox,
            Main.panel._rightBox,
        ];
        for (const entry of this._stashed.values()) {
            const parent = entry.indicator.container.get_parent();
            if (panelBoxes.includes(parent))
                this._reclaim(entry, parent);
        }

        const indicatorsByContainer = new Map();
        for (const [role, indicator] of Object.entries(Main.panel.statusArea)) {
            if (!this._stashed.has(role) &&
                this._isCollectable(role, indicator))
                indicatorsByContainer.set(indicator.container, [role, indicator]);
        }

        for (const box of panelBoxes) {
            for (const container of box.get_children()) {
                const entry = indicatorsByContainer.get(container);
                if (!entry)
                    continue;
                if (this._isKept(...entry)) {
                    this._watchKept(...entry);
                } else {
                    this._unwatchKept(entry[0]);
                    this._stash(...entry);
                }
            }
        }

        for (const role of [...this._stashed.keys()]) {
            if (!Main.panel.statusArea[role])
                this._release(role);
        }
        for (const role of [...this._kept.keys()]) {
            if (Main.panel.statusArea[role] !== this._kept.get(role))
                this._unwatchKept(role);
        }

        this._syncButtonVisibility(this._buttonIsNeeded());
        this._syncTheme();
    }

    _iconKey(indicator) {
        if (indicator.constructor.name === 'IndicatorTrayIcon')
            return `legacy:${indicator._icon.wm_class}`;

        const {id, title} = indicator._indicator;
        return `${title ?? ''}:${(id ?? '').replace(/[-_]?\d+$/, '')}`;
    }

    _isKept(role, indicator) {
        const key = this._indicatorKey(role, indicator);
        return this._isCollectedByDefault(indicator)
            ? this._settings.get_strv(VISIBLE_ICONS_KEY).includes(key)
            : !this._settings.get_strv(EXTENSION_ICONS_KEY).includes(key);
    }

    _isCollectedByDefault(indicator) {
        return this._isAppIndicator(indicator) || this._usesXpDrawer();
    }

    _setKept(role, indicator, kept) {
        const key = this._indicatorKey(role, indicator);
        if (this._isCollectedByDefault(indicator))
            this._setListed(VISIBLE_ICONS_KEY, key, kept);
        else
            this._setListed(EXTENSION_ICONS_KEY, key, !kept);
    }

    _setListed(settingKey, value, listed) {
        const values = this._settings.get_strv(settingKey)
            .filter(candidate => candidate !== value);
        if (listed)
            values.push(value);
        this._settings.set_strv(settingKey, values);
    }

    _watchKept(role, indicator) {
        if (this._kept.get(role) === indicator)
            return;

        this._unwatchKept(role);
        this._kept.set(role, indicator);
        if (this._isAppIndicator(indicator))
            indicator.container.show();
        indicator.connectObject(
            'captured-event',
            (_indicator, event) => this._trackPress(role, indicator, event),
            'destroy', () => {
                this._kept.delete(role);
                this._releaseClickIndicators.delete(indicator);
            },
            this
        );
        this._clickOnRelease(indicator);
    }

    _unwatchKept(role) {
        const indicator = this._kept.get(role);
        if (!indicator)
            return;

        this._kept.delete(role);
        indicator.disconnectObject(this);
        this._restoreClickOnPress(indicator);
    }

    _unwatchAllKept() {
        for (const role of [...this._kept.keys()])
            this._unwatchKept(role);
    }

    _clickOnRelease(indicator) {
        if (SHELL_VERSION < 50 || this._isAppIndicator(indicator) ||
            !indicator._clickGesture.get_recognize_on_press())
            return;

        indicator._clickGesture.set_recognize_on_press(false);
        this._releaseClickIndicators.add(indicator);
    }

    _restoreClickOnPress(indicator) {
        if (this._releaseClickIndicators.delete(indicator))
            indicator._clickGesture.set_recognize_on_press(true);
    }

    _shouldHoldPress(indicator, event) {
        return SHELL_VERSION < 50 && !this._isAppIndicator(indicator) &&
            global.stage.get_event_actor(event) === indicator;
    }

    _trackPress(role, indicator, event) {
        const type = event.type();
        if (type === Clutter.EventType.BUTTON_RELEASE) {
            const heldEvent = this._press?.heldEvent;
            this._stopPressTracking();
            if (heldEvent)
                indicator.event(heldEvent, false);
            return Clutter.EVENT_PROPAGATE;
        }
        if (type !== Clutter.EventType.BUTTON_PRESS ||
            event.get_button() !== Clutter.BUTTON_PRIMARY || this._drag)
            return Clutter.EVENT_PROPAGATE;

        this._stopPressTracking();
        const [x, y] = event.get_coords();
        const heldEvent = this._shouldHoldPress(indicator, event) ? event.copy() : null;
        this._press = {role, indicator, x, y, heldEvent};
        this._cursorTracker.connectObject(
            'position-invalidated', () => this._onPressMotion(),
            this
        );
        return heldEvent ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    _stopPressTracking() {
        this._press = null;
        this._cursorTracker.disconnectObject(this);
    }

    _onPressMotion() {
        const [x, y, mods] = global.get_pointer();
        if (!(mods & Clutter.ModifierType.BUTTON1_MASK)) {
            if (!this._press.heldEvent)
                this._stopPressTracking();
            return;
        }

        const {role, indicator, x: startX, y: startY} = this._press;
        const threshold = St.Settings.get().drag_threshold;
        if (Math.abs(x - startX) < threshold && Math.abs(y - startY) < threshold)
            return;

        this._stopPressTracking();
        if (Main.panel.statusArea[role] === indicator)
            this._beginDrag(role, indicator, x, y);
    }

    _beginDrag(role, indicator, x, y) {
        indicator._waitDoubleClickPromise?.cancel();
        closePopupMenu(indicator.menu, false);
        indicator.remove_style_pseudo_class('active');

        const [sourceX, sourceY] = indicator.get_transformed_position();
        const [width, height] = indicator.allocation.get_size();
        const clone = new Clutter.Clone({
            source: indicator,
            x: sourceX,
            y: sourceY,
            width,
            height,
        });
        Main.uiGroup.add_child(clone);
        Shell.util_set_hidden_from_pick(clone, true);

        const eventActor = new Clutter.Actor({reactive: true});
        Main.uiGroup.add_child(eventActor);
        eventActor.connectObject(
            'event', (_actor, event) => this._onDragEvent(event),
            this
        );

        this._drag = {
            role,
            indicator,
            fromOverflow: this._stashed.has(role),
            clone,
            eventActor,
            offsetX: sourceX - x,
            offsetY: sourceY - y,
            grab: Main.pushModal(eventActor),
            order: null,
        };
        indicator.opacity = 128;
        if (!this._drag.fromOverflow)
            this._syncButtonVisibility(true);
    }

    _onDragEvent(event) {
        const type = event.type();
        if (type === Clutter.EventType.MOTION) {
            const [x, y] = event.get_coords();
            const {clone, offsetX, offsetY, fromOverflow} = this._drag;
            clone.set_position(x + offsetX, y + offsetY);
            if (fromOverflow) {
                this._reorderDragged(x, y);
            } else {
                setStylePseudoClass(this._button, 'active',
                    this._dropTarget(x, y) === 'overflow');
            }
        } else if (type === Clutter.EventType.BUTTON_RELEASE &&
            event.get_button() === Clutter.BUTTON_PRIMARY) {
            this._endDrag(event.get_coords());
        } else if (type === Clutter.EventType.KEY_PRESS &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this._endDrag(null);
        }
        return Clutter.EVENT_STOP;
    }

    _dropTarget(x, y) {
        const target = global.stage.get_actor_at_pos(Clutter.PickMode.ALL, x, y);
        if ([this._button.container, this._xpDrawer.actor, this._menu.actor].some(actor => actor.contains(target)))
            return 'overflow';
        if (Main.panel.contains(target))
            return 'panel';
        return null;
    }

    _reorderDragged(x, y) {
        const {role, indicator} = this._drag;
        const order = this._orderAt(this._indicatorKey(role, indicator), x, y);
        if (!order)
            return;

        this._drag.order = order;
        this._relayoutGrid();
    }

    _orderAt(key, x, y) {
        const actor = global.stage.get_actor_at_pos(Clutter.PickMode.ALL, x, y);
        const target = this._orderedEntries().find(({cell}) => cell.contains(actor));
        if (!target || target.orderKey === key)
            return null;

        const {cell, orderKey} = target;
        const [cellX] = cell.get_transformed_position();
        const [cellWidth] = cell.get_transformed_size();
        const rtl = cell.get_text_direction() === Clutter.TextDirection.RTL;
        const after = x > cellX + cellWidth / 2 !== rtl;
        const stashedKeys = [...this._stashed.values()].map(entry => entry.orderKey);
        const current = [...new Set([...this._iconOrder(), ...stashedKeys])];
        const order = current.filter(candidate => candidate !== key);
        order.splice(order.indexOf(orderKey) + (after ? 1 : 0), 0, key);
        return order.join() === current.join() ? null : order;
    }

    _iconOrder() {
        return this._drag?.order ?? this._settings.get_strv(ICON_ORDER_KEY);
    }

    _indicatorKey(role, indicator) {
        return this._isAppIndicator(indicator) ? this._iconKey(indicator) : role;
    }

    _orderedEntries() {
        const order = this._iconOrder();
        const position = ({orderKey}) => {
            const index = order.indexOf(orderKey);
            return index < 0 ? order.length : index;
        };
        return [...this._stashed.values()].sort((a, b) => position(a) - position(b));
    }

    _endDrag(coords) {
        const {role, indicator, fromOverflow, clone, eventActor, grab, order} = this._drag;
        const target = coords ? this._dropTarget(...coords) : null;
        this._drag = null;
        Main.popModal(grab);
        this._xpDrawer.restartCollapseTimeout();
        eventActor.disconnectObject(this);
        eventActor.destroy();
        setStylePseudoClass(this._button, 'active', this._menu.isOpen);
        if (!fromOverflow)
            this._syncButtonVisibility(this._buttonIsNeeded());

        if (Main.panel.statusArea[role] !== indicator) {
            clone.destroy();
            return;
        }

        indicator.opacity = 255;
        if (target === (fromOverflow ? 'panel' : 'overflow')) {
            clone.destroy();
            if (fromOverflow) {
                closePopupMenu(this._menu);
            } else {
                const newOrder = this._orderAt(this._indicatorKey(role, indicator), ...coords);
                if (newOrder)
                    this._settings.set_strv(ICON_ORDER_KEY, newOrder);
            }
            this._setKept(role, indicator, fromOverflow);
            return;
        }
        if (order && target !== 'overflow') {
            clone.destroy();
            this._relayoutGrid();
            return;
        }

        const [x, y] = indicator.get_transformed_position();
        if (order)
            this._settings.set_strv(ICON_ORDER_KEY, order);
        this._snapBackClones.add(clone);
        clone.ease({
            x,
            y,
            duration: SNAP_BACK_ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => {
                this._snapBackClones.delete(clone);
                clone.destroy();
            },
        });
    }

    _buttonIsNeeded() {
        if (this._drag && !this._drag.fromOverflow)
            return true;

        return [...this._stashed.values()]
            .some(({indicator}) => indicator.visible);
    }

    _recordOrigin(parent, container) {
        const siblings = parent.get_children();
        const ownContainer = this._button.container;
        for (let index = siblings.indexOf(container) - 1; index >= 0; index--) {
            if (siblings[index] !== ownContainer)
                return {parent, after: siblings[index]};
        }
        return {parent, after: null};
    }

    _applyTrayIndicatorStyle(entry) {
        const currentStyle = entry.indicator.get_style() ?? '';
        if (currentStyle === entry.appliedStyle)
            return;

        entry.originalStyle = currentStyle;
        entry.appliedStyle = appendStyle(currentStyle, TRAY_INDICATOR_STYLE);
        entry.indicator.set_style(entry.appliedStyle);
        entry.indicator.queue_relayout();
    }

    _reclaim(entry, parent) {
        const container = entry.indicator.container;
        entry.origin = this._recordOrigin(parent, container);
        parent.remove_child(container);
        entry.cell.child = container;
        container.show();
        this._queueRelayout();
    }

    _stash(role, indicator) {
        if (!this._isCollectable(role, indicator))
            return;

        const container = indicator.container;
        const parent = container.get_parent();
        if (!parent)
            return;

        const origin = this._recordOrigin(parent, container);
        parent.remove_child(container);
        const cell = new St.Bin({
            style_class: 'simple-taskbar-tray-overflow-cell',
            child: container,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (!this._isAppIndicator(indicator))
            cell.add_style_class_name('simple-taskbar-tray-overflow-extension-cell');
        container.show();
        const entry = {
            indicator,
            origin,
            cell,
            orderKey: this._indicatorKey(role, indicator),
            originalStyle: indicator.get_style() ?? '',
            appliedStyle: null,
            clickCount: 0,
            lastClickTime: -1,
            lastClickX: -1,
            lastClickY: -1,
            iconNormalizer: new TrayIconNormalizer(indicator),
        };
        this._stashed.set(role, entry);
        this._queueRelayout();

        indicator.connectObject(
            'captured-event',
            (_indicator, event) =>
                this._handleIndicatorCapturedEvent(role, entry, event),
            this
        );

        indicator.connectObject(
            'destroy',
            () => this._forget(role),
            this
        );
        indicator.connectObject(
            'notify::visible',
            () => {
                this._queueRelayout();
                this._queueRescan();
            },
            'notify::hover',
            () => setStylePseudoClass(cell, 'hover', indicator.hover),
            this
        );
        indicator.connectObject(
            'notify::style',
            () => {
                if (!this._xpDrawer.actor.contains(indicator))
                    this._applyTrayIndicatorStyle(entry);
            },
            this
        );
        indicator.menu.connectObject(
            'open-state-changed',
            (_menu, open) => {
                this._syncIndicatorMenuStacking(indicator, open);
                setStylePseudoClass(cell, 'checked', open);
                this._xpDrawer.restartCollapseTimeout();
            },
            'activate', () => closePopupMenu(this._menu),
            this
        );
        indicator.menu.actor.connectObject(
            'captured-event',
            (actor, event) =>
                this._handleIndicatorMenuCapturedEvent(entry, actor, event),
            this
        );
        this._applyTrayIndicatorStyle(entry);
        this._syncIconSize(entry);
        this._clickOnRelease(indicator);
    }

    _syncIconSize(entry) {
        entry.iconNormalizer.setEnabled(
            this._settings.get_boolean(NORMALIZE_ICONS_KEY) && !this._usesXpDrawer());
    }

    _syncIconSizes() {
        for (const entry of this._stashed.values())
            this._syncIconSize(entry);
    }

    _forget(role) {
        const entry = this._stashed.get(role);
        if (!entry)
            return;

        this._stashed.delete(role);
        this._releaseClickIndicators.delete(entry.indicator);
        this._syncIndicatorMenuStacking(entry.indicator, false);
        this._queueRelayout();
    }

    _release(role) {
        const entry = this._stashed.get(role);
        if (!entry)
            return;

        this._stashed.delete(role);
        const {indicator, origin, cell} = entry;
        indicator.disconnectObject(this);
        this._restoreClickOnPress(indicator);
        this._syncIndicatorMenuStacking(indicator, false);
        indicator.menu.actor.disconnectObject(this);
        indicator.menu.disconnectObject(this);
        closePopupMenu(indicator.menu, false);
        if (indicator.menu instanceof PopupMenu.PopupMenu)
            indicator.menu.setSourceAlignment(0.5);
        entry.iconNormalizer.destroy();
        indicator.set_style(entry.originalStyle || null);
        indicator.queue_relayout();

        const container = indicator.container;
        if (cell.get_parent() === this._grid)
            this._grid.remove_child(cell);
        cell.child = null;
        cell.destroy();
        if (origin.parent) {
            const anchorIndex = origin.after
                ? origin.parent.get_children().indexOf(origin.after)
                : -1;
            origin.parent.insert_child_at_index(container, anchorIndex + 1);
            container.show();
            container.ensure_style();
            indicator.ensure_style();
        }
        this._relayoutGrid();
    }

    _relayoutGrid() {
        const retainedCells = new Set(
            [...this._stashed.values()].map(({cell}) => cell)
        );
        const gridRows = this._grid.get_children();
        for (const row of [...gridRows, this._xpDrawer.row]) {
            for (const cell of row.get_children()) {
                row.remove_child(cell);
                if (!retainedCells.has(cell))
                    cell.destroy();
            }
        }
        for (const row of gridRows)
            row.destroy();

        const cells = this._orderedEntries()
            .filter(({indicator}) => indicator.visible)
            .map(({cell}) => cell);
        if (this._usesXpDrawer()) {
            for (const cell of cells)
                this._xpDrawer.row.add_child(cell);
            if (cells.length === 0)
                this._xpDrawer.collapse();
        } else {
            this._addGridRows(cells);
        }
        this._menu.actor.set_width(-1);
        this._menu.actor.set_height(-1);
        this._syncButtonVisibility(this._buttonIsNeeded());
    }

    _addGridRows(cells) {
        for (let index = 0; index < cells.length; index += GRID_MAX_COLUMNS) {
            const row = new St.BoxLayout({
                style_class: 'simple-taskbar-tray-overflow-row',
                orientation: Clutter.Orientation.HORIZONTAL,
                x_expand: true,
            });
            for (const cell of cells.slice(index, index + GRID_MAX_COLUMNS))
                row.add_child(cell);
            this._grid.add_child(row);
        }
    }

    _releaseAll() {
        for (const role of [...this._stashed.keys()].reverse())
            this._release(role);
    }
}
