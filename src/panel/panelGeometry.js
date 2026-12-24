// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DODGE_WINDOW_MODE} from '../shared/autoHideSettings.js';
import {FLOATING_SNAP_MODE, dynamicTaskbarEnabled} from '../shared/panelModeSettings.js';
import {panelIsMinimumEdge, panelIsVertical} from '../shared/panelPositionUtils.js';
import {hasFullHeightWindowOnMonitor, hasWindowAffectingPanel} from './panelWindowQueries.js';

export function panelGeometry(
    settings,
    monitor,
    thickness,
    revealSize = 0,
    lengthPercentage = null,
    lengthOverride = null,
    edgeGap = 0
) {
    const vertical = panelIsVertical(settings);
    const minimumEdge = panelIsMinimumEdge(settings);
    const inset = Math.max(0, Math.floor(edgeGap));
    const fullLength = vertical ? monitor.height : monitor.width;
    const length = lengthOverride === null
        ? lengthPercentage === null
            ? fullLength
            : Math.floor(fullLength * lengthPercentage / 100)
        : Math.max(1, Math.min(fullLength, Math.floor(lengthOverride)));
    const width = vertical ? thickness : length;
    const height = vertical ? length : thickness;
    const x = vertical && !minimumEdge
        ? monitor.x + monitor.width - thickness - inset
        : vertical
            ? monitor.x + inset
            : monitor.x + Math.floor((monitor.width - length) / 2);
    const y = !vertical && !minimumEdge
        ? monitor.y + monitor.height - thickness - inset
        : !vertical
            ? monitor.y + inset
            : monitor.y + Math.floor((monitor.height - length) / 2);
    const hiddenOffset = minimumEdge
        ? (vertical ? x : y) - thickness - inset + revealSize
        : (vertical ? x : y) + thickness + inset - revealSize;

    return {
        vertical,
        x,
        y,
        width,
        height,
        visibleOffset: vertical ? x : y,
        hiddenOffset,
    };
}

function floatingPanelShouldSnap(settings, monitor, thickness, length, gap) {
    if (settings.get_string('taskbar-floating-snap-mode') === FLOATING_SNAP_MODE.FULL_HEIGHT_WINDOWS)
        return hasFullHeightWindowOnMonitor(monitor);

    const snapArea = panelGeometry(settings, monitor, thickness + gap * 2, 0, null, length);
    return hasWindowAffectingPanel(monitor, snapArea, DODGE_WINDOW_MODE.ALL_WINDOWS, 0);
}

export function floatingPanelEdgeGap(settings, monitor, thickness, length) {
    const gap = settings.get_int('taskbar-floating-gap');
    if (Main.overview.visibleTarget)
        return gap;

    if (settings.get_boolean('taskbar-floating-snap-to-edge') &&
        !settings.get_boolean('panel-autohide-enabled') &&
        !settings.get_boolean('panel-dodge-windows-enabled') &&
        floatingPanelShouldSnap(settings, monitor, thickness, length, gap)) {
        return 0;
    }

    return gap;
}

export function floatingPanelCornerRadius(settings, edgeGap) {
    if (!dynamicTaskbarEnabled(settings) && edgeGap === 0)
        return 0;

    return settings.get_int('taskbar-corner-radius');
}
