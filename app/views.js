/**
 * Views Module
 * Handles all DOM manipulation and view switching.
 * Subscribes to state changes and updates UI accordingly.
 */

const { States, appState } = require('./state');
const device = require('./device');

// Long press state (scoped to module)
let longPressTimers = {};
let longPressProgress = {};
let isLongPressing = {};

/**
 * Initialize views module - subscribe to state changes
 */
function init() {
    appState.on('change', ({ newState, data }) => {
        showView(newState, data);
    });
}

/**
 * Show a specific view based on state
 * @param {string} state - The state/view to show
 * @param {Object} data - Optional data for the view
 */
function showView(state, data = {}) {
    // Hide all view containers first
    $('#initText').hide();
    $('#addNewElements').hide();
    $('#runningElements').hide();
    $('#savedDeviceElements').prop('hidden', true);
    $('#statusText').hide().removeClass('hasHelpLink').empty();
    $('#topTextKBLink').hide();
    $('#topTextHeader').show();
    $('#atvDropdownContainer').hide();

    switch (state) {
        case States.INIT:
            showInitView();
            break;
        case States.SELECTING_DEVICE:
            $('#savedDeviceElements').prop('hidden', false);
            $('#savedDeviceError').text(data.message || '').prop('hidden', !data.message);
            setupDeviceDropdown('#savedDeviceDropdownContainer', 'savedDeviceDropdown', false);
            break;
        case States.SCANNING:
            showScanningView();
            break;
        case States.PAIRING_1:
        case States.PAIRING_2:
            showPairingView(data);
            break;
        case States.CONNECTING:
            showConnectingView(data);
            break;
        case States.CONNECTED:
            showConnectedView();
            break;
    }
}

/**
 * Show initialization view (loading spinner)
 */
function showInitView() {
    $('#initText').show();
}

/**
 * Show scanning view with loader
 */
function showScanningView() {
    $('#addNewElements').show();
    $('#loader').fadeIn();
    $('#pairingElements').hide();
    $('#pairCodeElements').hide();
    $('#cancelPairing').toggle(device.getPairedDevices().length > 0);
    setStatus('Please wait, scanning...');
    $('#pairingLoader').html(getLoader());
}

/**
 * Show pairing view
 * @param {Object} data - Contains device info
 */
function showPairingView(data = {}) {
    $('#addNewElements').show();
    $('#loader').hide();
    $('#pairingElements').show();
    $('#cancelPairing').show();
    $('#results').hide();
    $('#pairCodeElements').show();
    $('#pairCode').val('').focus();
    $('#pairStepNum').html('1');
    $('#pairProtocolName').html('Companion');
}

/**
 * Show connecting view
 */
function showConnectingView() {
    const retries = appState.connectRetries;
    if (retries > 0) {
        setStatus(`Connecting to ATV... (attempt ${retries + 1})`);
    } else {
        setStatus('Connecting to ATV...');
    }
}

/**
 * Show connected view with remote controls
 */
function showConnectedView() {
    $('#runningElements').show();
    $('#pairingElements').hide();
    $('#initText').hide();
    $('#statusText').hide().removeClass('hasHelpLink').empty();

    setupRemoteButtons();
    $('#atvDropdownContainer').show();
    setupDeviceDropdown('#atvDropdownContainer', 'remoteDropdown', true);
    setupKeyboardLink();
}

/**
 * Create device picker dropdown after scan
 * @param {string[]} devices - Array of device strings
 */
function createDevicePicker(devices) {
    $('#loader').hide();
    $('#statusText').hide().removeClass('hasHelpLink').empty();
    $('#pairingLoader').html('');
    $('#pairStepNum').html('1');
    $('#pairProtocolName').html('Companion');
    $('#results').show();
    $('#pairingElements').show();
    $('#cancelPairing').show();

    const options = devices.map(el => ({ id: el, text: el }));
    options.unshift({ id: '', text: 'Select a device to pair' });

    // Destroy existing select2 if present
    if ($('#atv_picker').data('select2')) {
        $('#atv_picker').select2('destroy');
    }
    $('#atv_picker').empty();

    $('#atv_picker').select2({
        data: options,
        placeholder: 'Select a device to pair',
        dropdownAutoWidth: true,
        minimumResultsForSearch: Infinity
    }).off('change').on('change', () => {
        const selected = $('#atv_picker').val();
        if (selected) {
            appState.transition(States.PAIRING_1, { device: selected });
        }
    });
}

/**
 * Setup the remote control buttons with click and long-press handlers
 */
function setupRemoteButtons() {
    $('.directionTable').fadeIn();
    $('#topTextKBLink').show();

    // Clear previous handlers and state
    longPressTimers = {};
    longPressProgress = {};
    isLongPressing = {};

    $('[data-key]').off('mousedown mouseup mouseleave');

    $('[data-key]').on('mousedown', function(e) {
        const key = $(this).data('key');
        const $button = $(this);

        if (longPressTimers[key]) {
            clearTimeout(longPressTimers[key]);
            clearInterval(longPressProgress[key]);
        }

        let progressValue = 0;
        isLongPressing[key] = true;

        $button.addClass('pressing');

        longPressProgress[key] = setInterval(() => {
            if (!isLongPressing[key]) return;

            progressValue += 2;
            const progressPercent = Math.min(progressValue, 100);
            const radiusPercent = 100 - progressPercent;

            const computedStyle = window.getComputedStyle($button[0]);
            let bgColor = computedStyle.backgroundColor;

            if (bgColor === 'rgba(0, 0, 0, 0)' || bgColor === 'transparent') {
                const isDarkMode = $('body').hasClass('darkMode');
                bgColor = isDarkMode ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)';
            }

            $button.css('background', `radial-gradient(circle, transparent ${radiusPercent}%, ${bgColor} ${radiusPercent}%)`);

            const scale = 1 + (progressPercent * 0.001);
            $button.css('transform', `scale(${scale})`);
        }, 20);

        longPressTimers[key] = setTimeout(() => {
            if (!isLongPressing[key]) return;

            clearInterval(longPressProgress[key]);
            $button.addClass('longpress-triggered');

            const computedStyle = window.getComputedStyle($button[0]);
            let successColor = computedStyle.backgroundColor;

            if (successColor === 'rgba(0, 0, 0, 0)' || successColor === 'transparent') {
                const isDarkMode = $('body').hasClass('darkMode');
                successColor = isDarkMode ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)';
            }

            $button.css('background', successColor);

            console.log(`Long press triggered for: ${key}`);
            window.sendCommand(key, true); // true indicates long press

            isLongPressing[key] = false;

            setTimeout(() => {
                $button.removeClass('pressing longpress-triggered');
                $button.css({ 'background': '', 'transform': '' });
            }, 200);
        }, 1000);
    });

    $('[data-key]').on('mouseup mouseleave', function(e) {
        const key = $(this).data('key');
        const $button = $(this);

        if (isLongPressing[key]) {
            if (longPressTimers[key]) {
                clearTimeout(longPressTimers[key]);
                longPressTimers[key] = null;
            }
            if (longPressProgress[key]) {
                clearInterval(longPressProgress[key]);
                longPressProgress[key] = null;
            }

            isLongPressing[key] = false;

            $button.removeClass('pressing');
            $button.css({ 'background': '', 'transform': '' });

            if (e.type === 'mouseup') {
                console.log(`Regular click for: ${key}`);
                window.sendCommand(key, false);
            }
        }
    });

    // Show/hide keyboard link based on credentials
    const creds = device.getActiveCredentials();
    if (creds && (creds.Companion || creds.companion)) {
        $('#topTextHeader').hide();
        $('#topTextKBLink').show();
    } else {
        $('#topTextHeader').show();
        $('#topTextKBLink').hide();
    }
}

/**
 * Setup device dropdown in footer for switching between paired devices
 */
function setupDeviceDropdown(container, id, connected) {
    const pairedDevices = device.getPairedDevices();
    const options = pairedDevices.map(({ name, credentials, active }, index) => {
        const wifiNames = credentials.wifiNames || [];
        return {
            id: String(index),
            text: wifiNames.length ? `${name} — ${wifiNames.join(', ')}` : name,
            selected: connected && active
        };
    });
    options.unshift({ id: '', text: '' });
    options.push({ id: 'addnew', text: 'Pair another Apple TV' });

    const $container = $(container);
    const $previous = $container.find('select');
    if ($previous.data('select2')) {
        $previous.select2('destroy');
    }
    const $dropdown = $('<select>').attr({ id, 'aria-label': 'Choose a paired Apple TV' });
    $container.empty().append($dropdown);

    $dropdown.select2({
        data: options,
        placeholder: 'Select an Apple TV',
        width: '200px',
        dropdownAutoWidth: true,
        minimumResultsForSearch: Infinity
    }).on('change', () => {
        const selected = $dropdown.val();
        if (selected === 'addnew') {
            appState.transition(States.SCANNING);
        } else if (selected) {
            const { credentials } = pairedDevices[Number(selected)];
            appState.transition(States.CONNECTING, { credentials });
        }
    });
}

/**
 * Setup keyboard link click handler
 */
function setupKeyboardLink() {
    $('#topTextKBLink a').off('click').on('click', (e) => {
        e.preventDefault();
        window.openKeyboard();
    });
}

/**
 * Set status text
 * @param {string} text - Status message
 * @param {Object} [options] - Optional status display options
 * @param {string} [options.helpUrl] - External troubleshooting URL to show below the message
 * @param {string} [options.helpLabel] - Label for the help link
 */
function setStatus(text, options = {}) {
    const $status = $('#statusText');
    $status.empty().text(text);
    if (options.helpUrl) {
        $status.addClass('hasHelpLink');
        const $link = $('<a>', {
            class: 'statusHelpLink',
            href: options.helpUrl,
            text: options.helpLabel || 'Troubleshooting help'
        }).on('click', (e) => {
            e.preventDefault();
            require('electron').shell.openExternal(options.helpUrl);
        });
        $status.append($link);
    } else {
        $status.removeClass('hasHelpLink');
    }
    $status.show();
}

/**
 * Show command feedback with fade animation
 */
function showCommandFeedback(text) {
    $('#cmdFade').html(text)
        .stop(true)
        .fadeOut(0)
        .css({ 'visibility': 'visible' })
        .fadeIn(200)
        .delay(800)
        .fadeOut(function() {
            $(this).css({ 'display': 'flex', 'visibility': 'hidden' });
        });
}

/**
 * Flash a button to indicate it was pressed
 */
function flashButton(key) {
    const el = $(`[data-key="${key}"]`);
    if (el.length > 0) {
        el.addClass('invert');
        setTimeout(() => el.removeClass('invert'), 500);
    }
}

/**
 * Toggle alt text visibility (for showing keyboard shortcuts)
 */
function toggleAltText(show) {
    if (show) {
        $('.keyText').show();
        $('.keyTextAlt').hide();
    } else {
        $('.keyText').hide();
        $('.keyTextAlt').show();
    }
}

/**
 * Get loader HTML
 */
function getLoader() {
    // This should match what's in loader.js
    return typeof window.getLoader === 'function' ? window.getLoader() : '';
}

module.exports = {
    init,
    showView,
    createDevicePicker,
    setStatus,
    showCommandFeedback,
    flashButton,
    toggleAltText,
    setupRemoteButtons
};
