
import { DreameClient } from 'node-dreame';

const REQUEST_TIMEOUT_MS = 15 * 1_000;
const PING_INTERVAL_SECONDS = Number(process.env.PING_INTERVAL_SECONDS ?? 60);

if (!Number.isFinite(PING_INTERVAL_SECONDS) || PING_INTERVAL_SECONDS <= 0) {
    throw new Error('PING_INTERVAL_SECONDS должен быть положительным числом');
}

const PING_INTERVAL_MS = PING_INTERVAL_SECONDS * 1_000;

const SVITLOBOT_KEY = process.env.SVITLOBOT_KEY;
const SVITLOBOT_BASE_URL = process.env.SVITLOBOT_BASE_URL?.replace(/\/+$/, '');

if (!SVITLOBOT_KEY) {
    throw new Error('Не указан SVITLOBOT_KEY в .env');
}

if (!SVITLOBOT_BASE_URL) {
    throw new Error('Не указан SVITLOBOT_BASE_URL в .env');
}

const dreame = new DreameClient({
    email: process.env.DREAME_EMAIL,
    password: process.env.DREAME_PASSWORD,
    region: process.env.DREAME_REGION || 'eu',
});

const SVITLOBOT_ON_URL = new URL('/channelPing', SVITLOBOT_BASE_URL);
SVITLOBOT_ON_URL.searchParams.set('channel_key', SVITLOBOT_KEY);

const SVITLOBOT_OFF_URL = new URL('/channelPingOff', SVITLOBOT_BASE_URL);
SVITLOBOT_OFF_URL.searchParams.set('channel_key', SVITLOBOT_KEY);

let previousOnline = null;
let isChecking = false;

// Отправка запроса в Svitlobot
async function sendSvitlobotPing(url, description) {
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        await response.arrayBuffer();

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        return true;
    } catch (error) {
        console.error(`[Svitlobot] ${description}: ошибка`, error.message);
        return false;
    }
}

// Проверка доступности выбранного устройства
async function checkDevice(deviceClient) {
    if (isChecking) {
        return;
    }

    isChecking = true;

    try {
        const result = await deviceClient.refreshFromCloud();

        const state = result?.state;

        if (result?.kind !== 'acked' || typeof state?.online !== 'boolean') {
            return;
        }

        const isOnline = state.online === true;
        const statusChanged = previousOnline !== isOnline;

        // ONLINE отправляем каждый интервал, OFFLINE — только при переходе.
        if (!isOnline && !statusChanged) {
            return;
        }

        const status = isOnline ? 'ONLINE' : 'OFFLINE';
        const url = isOnline ? SVITLOBOT_ON_URL : SVITLOBOT_OFF_URL;

        if (await sendSvitlobotPing(url, status)) {
            previousOnline = isOnline;
            if (statusChanged) {
                console.log(`Устройство: ${status}`);
            }
        }
    } catch (error) {
        console.error('[Dreame] Ошибка проверки:', error.message);
    } finally {
        isChecking = false;
    }
}

// Основной запуск
async function main() {
    await dreame.login();
    const devices = await dreame.getDevices();
    const device =
        devices.find(item => item.master && typeof item.online === 'boolean') ??
        devices.find(item => typeof item.online === 'boolean');

    if (!device) {
        throw new Error('Не найдено устройство со статусом online/offline');
    }

    const deviceClient = dreame.getVacuum(device);

    console.log(
        `Мониторинг «${device.name || device.model}». ` +
        `Интервал: ${PING_INTERVAL_SECONDS} сек.`
    );
    await checkDevice(deviceClient);

    setInterval(() => {
        checkDevice(deviceClient);
    }, PING_INTERVAL_MS);
}

main().catch(error => {
    console.error('Критическая ошибка:', error);
    process.exitCode = 1;
});
