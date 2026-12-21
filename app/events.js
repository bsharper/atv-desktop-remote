/**
 * Events Module
 * Handles all event binding: IPC, keyboard, window events.
 */

const { States, appState } = require('./state');
const device = require('./device');
const views = require('./views');

const PAIRING_HELP_URL = 'https://github.com/bsharper/atv-desktop-remote/blob/main/PAIRING.md';

let ipcRenderer;
let nativeTheme;
let remote;
let Menu;
let mb;

// Key mappings
const keymap = {
    'ArrowUp': 'up',
    'ArrowDown': 'down',
    'ArrowLeft': 'left',
    'ArrowRight': 'right',
    't': 'home',
    'l': 'home_hold',
    'Backspace': 'menu',
    'Escape': 'menu',
    'Space': 'play_pause',
    'Enter': 'select',
    'Previous': 'skip_backward',
    'Next': 'skip_forward',
    '[': 'skip_backward',
    ']': 'skip_forward',
    'g': 'top_menu',
    '+': 'volume_up',
    '=': 'volume_up',
    '-': 'volume_down',
    '_': 'volume_down'
};

const keyDescriptions = {
    'volume_down': 'Lower Volume',
    'volume_up': 'Raise Volume',
    'play_pause': 'play/pause',
    'home': 'TV',
    'home_hold': 'TV long press'
};

let qPresses = 0;
let autoKeyboardInterval = null;
let autoKeyboardPrimed = false;
let autoKeyboardWasVisible = false;
let autoKeyboardLastFocused = false;
let autoKeyboardJustClosed = false;
const POLL_TICK_MS  = 50;
const POLL_MIN_MS   = 250;
const POLL_MAX_MS   = 1000;

// Platform-aware helpers for keyboard log messages
const _win = process.platform === 'win32';
const _kb  = (emoji, label) => _win ? `[kb:${label}]` : `⌨️ ${emoji}`;
const _arr = process.platform === 'darwin' ? '→' : '->';
let pollIntervalMs  = POLL_MIN_MS;
let pollInFlight    = false;
let nextPollTime    = 0;

let _initialized = false;

/**
 * Initialize events module
 * @param {Object} options - Electron modules
 */
function init(options = {}) {
    if (_initialized) {
        console.warn('events.init() called more than once — ignoring');
        return;
    }
    _initialized = true;

    ipcRenderer = options.ipcRenderer || require('electron').ipcRenderer;
    remote = options.remote;
    nativeTheme = options.nativeTheme;
    Menu = options.Menu;
    mb = options.mb;

    setupIPC();
    setupKeyboard();
    setupWindowEvents();
    setupDeviceEvents();

    // Expose sendCommand globally for views module
    window.sendCommand = sendCommand;
    window.openKeyboard = openKeyboard;
}

/**
 * Setup IPC event listeners
 */
function setupIPC() {
    // Forward renderer console.log to main process stdout (guard against double-wrapping)
    if (!console._rendererForwardInstalled) {
        console._rendererForwardInstalled = true;
        const _util = require('util');
        const _origConsoleLog = console.log;
        console.log = function(...args) {
            _origConsoleLog.apply(console, args);
            ipcRenderer.invoke('rendererLog', _util.format(...args)).catch(() => {});
        };
    }

    ipcRenderer.on('shortcutWin', () => {
        handleDarkMode();
        views.toggleAltText(true);
    });

    ipcRenderer.on('scanDevicesResult', (event, devices) => {
        views.createDevicePicker(devices);
    });

    // Use original console.log to avoid re-forwarding main's own logs back to it
    ipcRenderer.on('mainLog', (event, txt) => {
        _origConsoleLog('[ main ] %s', txt.substring(0, txt.length - 1));
    });

    ipcRenderer.on('powerResume', () => {
        if (appState.state !== States.CONNECTED) return;
        // Reconnect after sleep/wake
        const creds = device.getActiveCredentials();
        if (creds) {
            appState.transition(States.CONNECTING, { credentials: creds });
        }
    });

    ipcRenderer.on('sendCommand', (event, key) => {
        console.log(`sendCommand from main: ${key}`);
        sendCommand(key);
    });

    ipcRenderer.on('kbfocus', () => {
        device.getKeyboardFocus().then(focused => {
            ipcRenderer.invoke('kbfocus-status', focused);
        });
    });

    ipcRenderer.on('keyboardWindowClosed', () => {
        autoKeyboardPrimed = false;
        autoKeyboardJustClosed = true;
        console.log(`${_kb('🔒', 'lock')} keyboard window closed by user ${_arr} unprimed`);
    });

    ipcRenderer.on('windowShow', () => {
        startAutoKeyboardPoll(!autoKeyboardJustClosed);
        autoKeyboardJustClosed = false;
    });

    ipcRenderer.on('windowHide', () => {
        stopAutoKeyboardPoll();
    });

    ipcRenderer.on('input-change', (event, data) => {
        device.setText(data);
    });
}

/**
 * Setup keyboard event listeners
 */
function setupKeyboard() {
    window.addEventListener('keyup', (e) => {
        if (e.key === 'Alt') {
            views.toggleAltText(true);
        }
    });

    window.addEventListener('keydown', (e) => {
        if (e.target?.id === 'pairWifiName') return;

        let key = e.key;
        if (key === ' ') key = 'Space';

        const mods = ['Control', 'Shift', 'Alt', 'Option', 'Fn', 'Hyper', 'OS', 'Super', 'Meta', 'Win']
            .filter(mod => e.getModifierState(mod));

        if (mods.length > 0 && mods[0] === 'Alt') {
            views.toggleAltText(false);
        }

        let shifted = false;
        if (mods.length === 1 && mods[0] === 'Shift') {
            shifted = true;
        } else if (mods.length > 0) {
            return; // Don't handle keys with other modifiers
        }

        // Quit on triple-q
        if (key === 'q') {
            qPresses++;
            if (qPresses === 3) ipcRenderer.invoke('quit');
        } else {
            qPresses = 0;
        }

        // Hide window on h
        if (key === 'h') {
            ipcRenderer.invoke('hideWindow');
            return;
        }

        // Open keyboard on k
        if (key === 'k') {
            openKeyboard();
            return;
        }

        // Handle pairing PIN entry
        if (!device.isConnected()) {
            if ($('#pairCode').is(':focus') && key === 'Enter') {
                submitPairingCode();
            }
            return;
        }

        // Don't send commands if pairing UI is visible
        if ($('#cancelPairing').is(':visible')) return;

        // Send mapped key command
        const mappedKey = keymap[key];
        if (mappedKey) {
            sendCommand(key, shifted);
            e.preventDefault();
        }
    });
}

/**
 * Setup window events
 */
function setupWindowEvents() {
    window.addEventListener('blur', () => {
        views.toggleAltText(true);
    });

    window.addEventListener('focus', () => {
        checkStaleConnection();
    });

    window.addEventListener('beforeunload', async (e) => {
        delete e['returnValue'];
        try {
            ipcRenderer.invoke('debug', 'beforeunload called');
            device.disconnect();
            ipcRenderer.invoke('debug', 'connection closed');
        } catch (err) {
            console.error(err);
        }
    });
}

/**
 * Setup device event listeners
 */
function setupDeviceEvents() {
    device.events.on('connected', () => {
        console.log('Device connected');
    });

    device.events.on('connection_lost', (error) => {
        if (appState.state !== States.CONNECTED) return;
        console.log('Connection lost, attempting reconnect...');
        const creds = device.getActiveCredentials();
        if (creds) {
            appState.transition(States.CONNECTING, { credentials: creds });
        }
    });
}

/**
 * Check if connection is stale and reconnect if needed
 */
function checkStaleConnection() {
    // Only check if we're in connected state with valid credentials
    if (appState.state !== States.CONNECTED) {
        return;
    }

    if (!device.hasValidCredentials()) {
        return;
    }

    if (appState.isConnectionStale()) {
        console.log('Connection is stale, triggering reconnect...');
        const creds = device.getActiveCredentials();
        if (creds) {
            appState.transition(States.CONNECTING, { credentials: creds });
        }
    }
}

/**
 * Send a command to the Apple TV
 * @param {string} key - Key pressed
 * @param {boolean} shifted - Whether shift was held (long press)
 */
async function sendCommand(key, shifted = false) {
    // Update activity timestamp
    appState.updateActivity();
    ipcRenderer.invoke('flashTrayIcon').catch(() => {});

    if (key === 'Pause') key = 'Space';

    let cmd = keymap[key];
    if (Object.values(keymap).includes(key)) cmd = key;

    // Visual feedback
    let displayKey = cmd;
    if (displayKey === 'Play') displayKey = 'Pause';
    views.flashButton(displayKey);

    // Get display name for feedback
    let desc = keyDescriptions[cmd] || cmd;
    views.showCommandFeedback(desc);

    console.log(`Keydown: ${key}, sending command: ${cmd} (shifted: ${shifted})`);

    try {
        if (shifted) {
            await device.sendKey(cmd, 'Hold');
        } else {
            await device.sendKey(cmd);
        }
    } catch (err) {
        console.error('sendKey error:', err);
    }
}

/**
 * Start polling for Apple TV keyboard focus to auto-open the keyboard window.
 *
 * Priming rules:
 *   - Starts primed when the main window becomes visible.
 *   - Fires (opens keyboard) when focused + primed + window not already open.
 *   - Unprimes when the keyboard window closes (user dismissed or auto-close).
 *   - Re-primes on a focused→unfocused transition while unprimed, so the next
 *     time the user navigates to a search field it will open again.
 */
function startAutoKeyboardPoll(prime = true) {
    if (autoKeyboardInterval) return;
    if (prime) autoKeyboardPrimed = true;
    autoKeyboardWasVisible = false;
    autoKeyboardLastFocused = false;
    pollIntervalMs = POLL_MIN_MS;
    pollInFlight   = false;
    nextPollTime   = 0;
    console.log(`${_kb('▶️ ', 'start')} auto-keyboard polling started (${autoKeyboardPrimed ? 'primed' : 'unprimed'})`);

    autoKeyboardInterval = setInterval(async () => {
        if (pollInFlight) return;
        if (Date.now() < nextPollTime) return;
        if (localStorage.getItem('autoKeyboard') === 'false') return;
        if (appState.state !== States.CONNECTED) return;

        pollInFlight = true;
        const pollStart = Date.now();

        // Check visibility first — skip the ATV network call if window is already open
        let visible;
        try {
            visible = await ipcRenderer.invoke('isInputWindowVisible');
        } catch (err) {
            console.error(`${_kb('❌', 'err')} auto-keyboard poll error (visibility):`, err);
            pollInFlight = false;
            nextPollTime = pollStart + pollIntervalMs;
            return;
        }

        // Window just closed → unprime so we don't immediately reopen
        if (autoKeyboardWasVisible && !visible) {
            autoKeyboardPrimed = false;
            console.log(`${_kb('🔒', 'lock')} keyboard window auto-closed ${_arr} unprimed`);
        }
        autoKeyboardWasVisible = visible;

        if (!visible) {
            // Keyboard window is closed — query the ATV for focus state
            let focused;
            try {
                focused = await device.getKeyboardFocus();
            } catch (err) {
                console.error(`${_kb('❌', 'err')} auto-keyboard poll error (focus):`, err);
                pollInFlight = false;
                nextPollTime = pollStart + pollIntervalMs;
                return;
            }

            // Focused→unfocused transition while unprimed → re-prime for next search
            if (!autoKeyboardPrimed && autoKeyboardLastFocused && !focused) {
                autoKeyboardPrimed = true;
                console.log(`${_kb('🔑', 'prime')} keyboard unfocused while unprimed ${_arr} re-primed`);
            }

            // Log focus state transitions
            if (focused && !autoKeyboardLastFocused) {
                console.log(`${_kb('🟢', 'on')} keyboard focused (primed: ${autoKeyboardPrimed})`);
            } else if (!focused && autoKeyboardLastFocused) {
                console.log(`${_kb('⚪️', 'off')} keyboard unfocused (primed: ${autoKeyboardPrimed})`);
            }

            // Open keyboard if primed and keyboard has focus
            if (autoKeyboardPrimed && focused) {
                console.log(`${_kb('🪄', 'open')} auto-opening keyboard window`);
                openKeyboard();
            }

            autoKeyboardLastFocused = focused;
        }

        // Adapt polling interval based on how long this poll took
        const elapsed = Date.now() - pollStart;
        if (elapsed >= pollIntervalMs) {
            pollIntervalMs = Math.min(elapsed + POLL_TICK_MS, POLL_MAX_MS);
            console.log(`${_kb('⏱️', 'slow')} poll took ${elapsed}ms ${_arr} interval backed off to ${pollIntervalMs}ms`);
        } else {
            pollIntervalMs = Math.max(pollIntervalMs - POLL_TICK_MS, POLL_MIN_MS);
        }
        nextPollTime = pollStart + pollIntervalMs;
        pollInFlight = false;
    }, POLL_TICK_MS);
}

/**
 * Stop auto-keyboard polling and reset priming state.
 */
function stopAutoKeyboardPoll() {
    if (autoKeyboardInterval) {
        clearInterval(autoKeyboardInterval);
        autoKeyboardInterval = null;
        console.log(`${_kb('🛑', 'stop')} auto-keyboard polling stopped`);
    }
    autoKeyboardPrimed = false;
    autoKeyboardWasVisible = false;
    autoKeyboardLastFocused = false;
    pollIntervalMs = POLL_MIN_MS;
    pollInFlight   = false;
    nextPollTime   = 0;
}

/**
 * Open the keyboard input window
 */
function openKeyboard() {
    ipcRenderer.invoke('openInputWindow');
    setTimeout(() => {
        device.getText().then(text => {
            ipcRenderer.invoke('current-text', text || '');
        });
    }, 10);
}

/**
 * Submit pairing code
 */
function submitPairingCode() {
    console.log('submitPairingCode called');
    const code = $('#pairCode').val();
    console.log('Code entered:', code, 'Length:', code.length);

    if (!code || code.length !== 4) {
        console.log('Invalid code length, ignoring');
        return;
    }

    $('#pairCode').val('');
    const wifiName = $('#pairWifiName').val().trim();
    console.log('Calling finishPair2...');
    device.finishPair2(code)
        .then((credentials) => {
            console.log('finishPair2 succeeded, got credentials');
            const savedCredentials = device.saveCredentials(appState.pairDevice, credentials, wifiName);
            appState.transition(States.CONNECTING, { credentials: savedCredentials });
        })
        .catch(err => {
            console.error('Pairing failed:', err);
            views.setStatus('Pairing failed - restarting. Check PIN and try again.', {
                helpUrl: PAIRING_HELP_URL,
                helpLabel: 'Pairing troubleshooting'
            });
            restartPairing();
        });
}

/**
 * Restart pairing after a failure
 */
function restartPairing() {
    const deviceName = appState.pairDevice;
    if (deviceName) {
        console.log('Restarting pairing for:', deviceName);
        // Small delay to let user see the error message
        setTimeout(() => {
            device.startPair(deviceName)
                .then(() => {
                    console.log('Pairing restarted successfully');
                    views.setStatus('Enter the new PIN shown on your TV.');
                    $('#pairCode').val('').focus();
                })
                .catch(err => {
                    console.error('Failed to restart pairing:', err);
                    views.setStatus('Could not restart pairing. Please try again.');
                    appState.transition(States.SCANNING);
                });
        }, 1500);
    } else {
        appState.transition(States.SCANNING);
    }
}

/**
 * Setup pairing UI handlers - called when entering pairing state
 */
function setupPairingHandlers() {
    console.log('Setting up pairing handlers');

    // Remove old handlers first (including mouse handlers that could interfere)
    $('#pairButton').off('click mousedown mouseup');

    // Add mousedown handler (more reliable than click for this context)
    $('#pairButton').on('mousedown', (e) => {
        console.log('Pair button mousedown');
        e.preventDefault();
        submitPairingCode();
    });

    // Also handle Enter key in the input
    $('#pairCode').off('keydown').on('keydown', (e) => {
        if (e.key === 'Enter') {
            console.log('Enter pressed in pairCode input');
            e.preventDefault();
            submitPairingCode();
        }
    });
}

/**
 * Handle dark mode changes
 */
function handleDarkMode() {
    if (!nativeTheme) return;

    try {
        const uimode = localStorage.getItem('uimode') || 'systemmode';
        const alwaysUseDarkMode = uimode === 'darkmode';
        const neverUseDarkMode = uimode === 'lightmode';

        const darkModeEnabled = (nativeTheme.shouldUseDarkColors || alwaysUseDarkMode) && !neverUseDarkMode;

        if (darkModeEnabled) {
            $('body').addClass('darkMode');
            $('#s2style-sheet').attr('href', 'css/select2-inverted.css');
            ipcRenderer.invoke('uimode', 'darkmode');
        } else {
            $('body').removeClass('darkMode');
            $('#s2style-sheet').attr('href', 'css/select2.min.css');
            ipcRenderer.invoke('uimode', 'lightmode');
        }
    } catch (err) {
        console.error('Error setting dark mode:', err);
    }
}

/**
 * Setup tray context menu
 */
function setupContextMenu() {
    if (!mb || !Menu) return;

    const tray = mb.tray;
    const mode = localStorage.getItem('uimode') || 'systemmode';

    const subMenu = Menu.buildFromTemplate([
        { type: 'checkbox', id: 'systemmode', click: (e) => setUIMode(e), label: 'Follow system settings', checked: mode === 'systemmode' },
        { type: 'checkbox', id: 'darkmode', click: (e) => setUIMode(e), label: 'Dark mode', checked: mode === 'darkmode' },
        { type: 'checkbox', id: 'lightmode', click: (e) => setUIMode(e), label: 'Light mode', checked: mode === 'lightmode' }
    ]);

    const topChecked = JSON.parse(localStorage.getItem('alwaysOnTopChecked') || 'false');
    const autoKeyboardChecked = localStorage.getItem('autoKeyboard') !== 'false';

    const contextMenu = Menu.buildFromTemplate([
        { type: 'checkbox', label: 'Always on-top', click: toggleAlwaysOnTop, checked: topChecked },
        { type: 'checkbox', label: 'Automatically open/close keyboard', click: toggleAutoKeyboard, checked: autoKeyboardChecked },
        { type: 'separator' },
        { role: 'about', label: 'About' },
        { type: 'separator' },
        { label: 'Appearance', submenu: subMenu },
        { label: 'Change hotkey', click: () => ipcRenderer.invoke('loadHotkeyWindow') },
        { type: 'separator' },
        { label: 'Clear saved data', click: clearSavedData },
        { type: 'separator' },
        { label: 'Quit', click: () => remote.app.quit() }
    ]);

    tray.removeAllListeners('right-click');
    tray.on('right-click', () => {
        mb.tray.popUpContextMenu(contextMenu);
    });
}

function setUIMode(event) {
    localStorage.setItem('uimode', event.id);
    event.menu.items.forEach(el => {
        el.checked = el.id === event.id;
    });
    setTimeout(handleDarkMode, 1);
}

function toggleAlwaysOnTop(event) {
    localStorage.setItem('alwaysOnTopChecked', String(event.checked));
    ipcRenderer.invoke('alwaysOnTop', String(event.checked));
}

function toggleAutoKeyboard(event) {
    localStorage.setItem('autoKeyboard', String(event.checked));
}

async function clearSavedData() {
    const result = await remote.dialog.showMessageBox({
        type: 'warning',
        buttons: ['Cancel', 'Clear'],
        defaultId: 0,
        message: 'Clear all saved data?',
        detail: 'This will remove all paired devices and preferences. You will need to pair your Apple TV again.',
    });
    if (result.response === 1) {
        localStorage.clear();
        device.disconnect();
        appState.reset();
        appState.transition(States.SCANNING);
    }
}

/**
 * Start scanning for devices
 */
async function startScan() {
    appState.transition(States.SCANNING);

    try {
        const devices = await device.scan();
        views.createDevicePicker(devices);
    } catch (err) {
        console.error('Scan failed:', err);
        views.setStatus('Scan failed. Please try again.');
    }
}

/**
 * Start pairing with selected device
 */
async function startPairing(deviceName) {
    try {
        await device.startPair(deviceName);
        // View update happens via state change
    } catch (err) {
        console.error('Start pairing failed:', err);
        views.setStatus('Could not start pairing. Please try again.', {
            helpUrl: PAIRING_HELP_URL,
            helpLabel: 'Pairing troubleshooting'
        });
        appState.transition(States.SCANNING);
    }
}

// Subscribe to state changes that need action
let currentScan;
appState.on(States.SCANNING, () => {
    const scan = device.scan();
    currentScan = scan;
    scan.then(devices => {
        if (currentScan === scan && appState.state === States.SCANNING) {
            views.createDevicePicker(devices);
        }
    });
});

appState.on(States.PAIRING_1, (data) => {
    // Setup button/input handlers for pairing
    setupPairingHandlers();

    if (data.device) {
        const $wifiName = $('#pairWifiName');
        let edited = false;
        $wifiName.val('').off('input.wifiName').on('input.wifiName', () => { edited = true; });
        ipcRenderer.invoke('currentWifiName').then(name => {
            if (!edited && appState.state === States.PAIRING_1 && appState.pairDevice === data.device) {
                $wifiName.val(name);
            }
        }).catch(() => {});

        device.startPair(data.device).catch(err => {
            console.error('Start pairing failed:', err);
            views.setStatus('Could not start pairing.', {
                helpUrl: PAIRING_HELP_URL,
                helpLabel: 'Pairing troubleshooting'
            });
        });
    }
});

appState.on(States.CONNECTING, (data) => {
    if (data.credentials && appState.connectRetries === 0) {
        device.connectWithRetry(data.credentials).catch(err => {
            console.error('Connection workflow failed:', err);
        });
    }
});

module.exports = {
    init,
    sendCommand,
    openKeyboard,
    submitPairingCode,
    setupPairingHandlers,
    restartPairing,
    checkStaleConnection,
    handleDarkMode,
    setupContextMenu,
    startScan,
    startPairing
};
