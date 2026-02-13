/**
 * Device Module
 * Handles all Apple TV device operations: scanning, pairing, connecting, commands.
 * Wraps atvjs library and manages credential storage.
 */

const atvjs = require('@bharper/atv-js');
const EventEmitter = require('events');
const { States, appState } = require('./state');

const events = new EventEmitter();

// Connection state
let connection = null;
let pairingSession = null;
let pairingDevice = null;

// Retry configuration
const CONNECT_RETRY_DELAY = 1000; // ms between retries
const SCAN_TIMEOUT_MS = process.platform === 'linux' ? 10000 : 5000;
const SCAN_ATTEMPTS = process.platform === 'linux' ? 3 : 2;

// Keep recent discovery snapshot to reduce follow-up rescans that can fail intermittently
let lastDiscoveredDevices = [];

async function discoverDevices(timeout = SCAN_TIMEOUT_MS, attempts = SCAN_ATTEMPTS) {
    let devices = [];
    let lastError = null;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const found = await atvjs.scan(timeout);
            if (Array.isArray(found) && found.length > 0) {
                devices = found;
                break;
            }
        } catch (err) {
            lastError = err;
        }
        console.log(`ATV discovery attempt ${attempt}/${attempts} found 0 devices`);
    }

    if (devices.length === 0 && lastError) {
        throw lastError;
    }

    // De-duplicate by address (or identifier fallback)
    const deduped = new Map();
    devices.forEach((d) => {
        const key = d.address || d.identifier || `${d.name}-${d.port || ''}`;
        if (!deduped.has(key)) {
            deduped.set(key, d);
        }
    });

    const result = Array.from(deduped.values());
    if (result.length > 0) {
        lastDiscoveredDevices = result;
    }
    console.log(`ATV discovery complete: ${result.length} device(s)`);
    return result;
}

/**
 * Scan for Apple TV devices on the network
 * @param {number} timeout - Scan timeout in ms
 * @returns {Promise<string[]>} Array of device strings in format "Name (IP)"
 */
async function scan(timeout = SCAN_TIMEOUT_MS) {
    try {
        const devices = await discoverDevices(timeout, SCAN_ATTEMPTS);
        return devices.map(d => `${d.name} (${d.address})`);
    } catch (err) {
        console.error('Scan error:', err);
        return [];
    }
}

/**
 * Start pairing with a device (Companion)
 * @param {string} deviceString - Device in format "Name (IP)"
 */
async function startPair(deviceString) {
    // Parse device string to get IP - match the LAST parenthesized value
    // Handles device names with parentheses like "Upstairs Bedroom (3) (192.168.1.223)"
    const match = deviceString.match(/\(([^)]+)\)$/);
    if (!match) {
        throw new Error('Invalid device string format');
    }
    const ip = match[1];

    // Scan to get full device info
    const devices = await discoverDevices(SCAN_TIMEOUT_MS, SCAN_ATTEMPTS);
    const device = devices.find(d => d.address === ip);
    if (!device) {
        throw new Error('Device not found');
    }

    pairingDevice = device;

    // Start Companion pairing
    pairingSession = await atvjs.startCompanionPairing(device);
    pairingSession._phase = 1;
    pairingSession._device = device;

    return { phase: 1, protocol: 'Companion' };
}

/**
 * Backward-compatible alias for legacy two-phase flow.
 * @param {string} pin - 4-digit PIN from Apple TV screen
 */
async function finishPair1(pin) {
    return finishPair2(pin);
}

/**
 * Complete Companion pairing with PIN
 * @param {string} pin - 4-digit PIN from Apple TV screen
 * @returns {Promise<Object>} Complete credentials
 */
async function finishPair2(pin) {
    if (!pairingSession) {
        throw new Error('No Companion pairing session active');
    }

    // Complete Companion pairing
    const companionCreds = await atvjs.finishCompanionPairing(pairingSession, pin);

    // Build complete credentials object
    const credentials = {
        airplay: '',
        companion: atvjs.serializeCredentials(companionCreds),
        device: {
            name: pairingDevice.name,
            address: pairingDevice.address,
            port: pairingDevice.port,
            airplayPort: pairingDevice.airplayPort,
            identifier: pairingDevice.identifier
        }
    };

    // Clean up pairing state
    pairingSession = null;
    pairingDevice = null;

    return credentials;
}

function normalizeCredentials(credentials) {
    if (!credentials) {
        return null;
    }
    return {
        airplay: credentials.airplay || credentials.credentials || '',
        companion: credentials.companion || credentials.Companion || null
    };
}

function buildCredentialsFromSnapshot(snapshot) {
    return {
        airplay: snapshot.airplay || '',
        companion: snapshot.companion,
        device: {
            name: snapshot.device.name,
            address: snapshot.device.address,
            port: snapshot.device.port,
            airplayPort: snapshot.device.airplayPort,
            identifier: snapshot.device.identifier
        }
    };
}

function getCredIdentifier(creds) {
    if (!creds) {
        return null;
    }
    return (creds.device && creds.device.identifier) || creds.identifier || null;
}

function getCredCompanion(creds) {
    if (!creds) {
        return null;
    }
    return creds.companion || creds.Companion || null;
}

function credentialsMatch(left, right) {
    if (!left || !right) {
        return false;
    }

    const leftIdentifier = getCredIdentifier(left);
    const rightIdentifier = getCredIdentifier(right);
    if (leftIdentifier && rightIdentifier) {
        return leftIdentifier === rightIdentifier;
    }

    const leftCompanion = getCredCompanion(left);
    const rightCompanion = getCredCompanion(right);
    if (leftCompanion && rightCompanion) {
        return leftCompanion === rightCompanion;
    }

    return false;
}

function persistUpdatedCredentialsIfNeeded(providedCredentials, usedCredentials) {
    if (!usedCredentials) {
        return;
    }

    const updatedCredentials = buildCredentialsFromSnapshot(usedCredentials);
    setActiveCredentials(updatedCredentials);

    const all = getAllCredentials();
    let didUpdateStored = false;

    Object.keys(all).forEach((name) => {
        if (credentialsMatch(all[name], providedCredentials)) {
            all[name] = updatedCredentials;
            didUpdateStored = true;
        }
    });

    if (didUpdateStored) {
        localStorage.setItem(CREDS_KEY, JSON.stringify(all));
    }
}

function shouldMigrateProvidedCredentials(credentials) {
    if (!credentials) {
        return false;
    }

    // Legacy shape from older app versions
    if (credentials.credentials || credentials.Companion) {
        return true;
    }

    // Missing device metadata means we can now enrich persisted creds
    if (!credentials.device) {
        return true;
    }

    return false;
}

/**
 * Connect to an Apple TV using credentials, with retry logic
 * @param {Object} credentials - Credentials object
 * @param {boolean} isRetry - Whether this is a retry attempt
 */
async function connect(credentials, isRetry = false) {
    const normalized = normalizeCredentials(credentials);
    if (!normalized) {
        throw new Error('Invalid credentials format. Please re-pair your Apple TV.');
    }

    const creds = {
        airplay: normalized.airplay || '',
        companion: normalized.companion
    };
    let device = credentials.device;

    // If device info not stored in credentials, we need to scan
    if (!device) {
        const devices = lastDiscoveredDevices.length > 0
            ? lastDiscoveredDevices
            : await discoverDevices(SCAN_TIMEOUT_MS, SCAN_ATTEMPTS);
        if (credentials.identifier) {
            device = devices.find(d => d.identifier === credentials.identifier);
        }
        if (!device && devices.length > 0) {
            device = devices[0];
        }
        if (!device) {
            throw new Error('Could not find Apple TV on network. Make sure it is powered on.');
        }
    }

    // Validate credentials format
    if (!creds.companion) {
        throw new Error('Invalid credentials format. Please re-pair your Apple TV.');
    }

    // Connect using atvjs
    connection = await atvjs.connect(device, creds);
    window.atvConnection = connection;

    if (!connection.usedCredentialsMatchProvided || shouldMigrateProvidedCredentials(credentials)) {
        persistUpdatedCredentialsIfNeeded(credentials, connection.usedCredentials);
    }

    // Set up connection lost handler
    atvjs.onConnectionLost(connection, (error) => {
        console.log('Connection lost:', error);
        connection = null;
        window.atvConnection = null;
        events.emit('connection_lost', error);
    });

    events.emit('connected');
    return true;
}

/**
 * Connect with automatic retry on failure
 * Uses appState to track retry count
 * @param {Object} credentials
 */
async function connectWithRetry(credentials) {
    try {
        await connect(credentials);
        appState.transition(States.CONNECTED);
    } catch (err) {
        console.error('Connection failed:', err.message);

        if (appState.shouldRetryConnection()) {
            console.log(`Retrying connection (attempt ${appState.connectRetries + 1})...`);
            // Stay in CONNECTING state (increments retry counter)
            appState.transition(States.CONNECTING, { credentials });

            await new Promise(resolve => setTimeout(resolve, CONNECT_RETRY_DELAY));
            return connectWithRetry(credentials);
        } else {
            console.log('Max retries reached, falling back to scan');
            appState.transition(States.SCANNING);
            throw err;
        }
    }
}

/**
 * Disconnect from the Apple TV
 */
function disconnect() {
    if (connection) {
        atvjs.disconnect(connection);
        connection = null;
    }
}

/**
 * Check if connected
 */
function isConnected() {
    return connection && atvjs.isConnected(connection);
}

/**
 * Send a remote control key
 * @param {string} key - Key name (up, down, left, right, select, menu, etc.)
 * @param {string} action - Optional action type ('Hold', 'DoubleTap')
 */
async function sendKey(key, action) {
    if (!connection) {
        throw new Error('Not connected');
    }

    // Handle long-press keys
    if (action === 'Hold') {
        if (key === 'home' || key === 'home_hold') {
            key = 'home_hold';
        }
    }

    await atvjs.sendKey(connection, key);
}

/**
 * Check if keyboard is focused on Apple TV
 */
async function getKeyboardFocus() {
    if (!connection) return false;
    try {
        return await atvjs.getKeyboardFocusState(connection);
    } catch (err) {
        console.error('getKeyboardFocus error:', err);
        return false;
    }
}

/**
 * Get current text from focused keyboard field
 */
async function getText(tries = 3) {
    if (!connection) return null;
    try {
        let text = await atvjs.getText(connection);
        text = text.trim();
        if ((text === null || text === '') && tries > 0) {
            tries--;
            await new Promise(resolve => setTimeout(resolve, 100));
            
            return await getText(tries);
        }
        console.log(`getText text: ${text}, tries: ${tries}`);
        return text;
    } catch (err) {
        console.error('getText error:', err);
        return null;
    }
}

/**
 * Set text in focused keyboard field
 */
async function setText(text) {
    if (!connection) return;
    try {
        await atvjs.setText(connection, text);
    } catch (err) {
        console.error('setText error:', err);
    }
}

// ============ Credential Storage ============

const CREDS_KEY = 'remote_credentials';
const ACTIVE_CREDS_KEY = 'atvcreds';

/**
 * Save credentials for a device
 * @param {string} name - Device name
 * @param {Object} creds - Credentials object
 */
function saveCredentials(name, creds) {
    let parsed = creds;
    if (typeof creds === 'string') {
        parsed = JSON.parse(creds);
    }

    const all = getAllCredentials();
    all[name] = parsed;
    localStorage.setItem(CREDS_KEY, JSON.stringify(all));
}

/**
 * Get all saved credentials
 * @returns {Object} Map of device name to credentials
 */
function getAllCredentials() {
    try {
        return JSON.parse(localStorage.getItem(CREDS_KEY) || '{}');
    } catch {
        return {};
    }
}

/**
 * Get credentials for a specific device, or the first available
 * @param {string} name - Optional device name
 * @returns {Object|null}
 */
function getCredentials(name) {
    const all = getAllCredentials();
    const keys = Object.keys(all);

    if (keys.length === 0) return null;

    if (name && all[name]) {
        return all[name];
    }

    // Return first available
    return all[keys[0]];
}

/**
 * Get the currently active credentials
 */
function getActiveCredentials() {
    try {
        const creds = localStorage.getItem(ACTIVE_CREDS_KEY);
        if (!creds || creds === 'false') return null;
        return JSON.parse(creds);
    } catch {
        return null;
    }
}

/**
 * Set the active credentials
 */
function setActiveCredentials(creds) {
    localStorage.setItem(ACTIVE_CREDS_KEY, JSON.stringify(creds));
}

/**
 * Get list of saved device names
 */
function getSavedDeviceNames() {
    return Object.keys(getAllCredentials());
}

/**
 * Check if we have valid credentials stored
 */
function hasValidCredentials() {
    const creds = getActiveCredentials();
    if (!creds) return false;

    return Boolean(creds.companion || creds.Companion);
}

module.exports = {
    // Scanning
    scan,

    // Pairing
    startPair,
    finishPair1,
    finishPair2,

    // Connection
    connect,
    connectWithRetry,
    disconnect,
    isConnected,

    // Commands
    sendKey,
    getKeyboardFocus,
    getText,
    setText,

    // Credentials
    saveCredentials,
    getAllCredentials,
    getCredentials,
    getActiveCredentials,
    setActiveCredentials,
    getSavedDeviceNames,
    hasValidCredentials,

    // Events
    events
};
