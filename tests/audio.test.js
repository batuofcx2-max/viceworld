// Ses mantığı testleri. (Duyulabilirlik ve kırpılma sınaması tarayıcıda yapılır: tests/e2e.js)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../app/assets/audio.js');

const state = (extra = {}) => ({ flow: 'playing', inCar: false, speed: 0, throttle: 0, skid: 0, wanted: 0, sirens: [], ...extra });

test('ses: menü, serbest dolaşım, kovalamaca ve duraklatma', () => {
	assert.deepStrictEqual(A.direct(state({ flow: 'menu' })), { engine: null, skid: 0, siren: 0, music: 'menu', duck: 1 });
	assert.strictEqual(A.direct(state()).music, 'cruise');
	assert.strictEqual(A.direct(state()).engine, null);
	assert.strictEqual(A.direct(state({ wanted: 1 })).music, 'chase');
	for (const flow of ['paused', 'map']) {
		const paused = A.direct(state({ flow, inCar: true, speed: 2000, wanted: 3, sirens: [100] }));
		assert.strictEqual(paused.engine, null);
		assert.strictEqual(paused.siren, 0);
		assert.ok(paused.duck < 1);
		assert.strictEqual(paused.music, 'chase');
	}
});

test('motor: hızla yükselen vitesli ses, gazla güçlenir, geri viteste de çalışır', () => {
	const engine = (speed, throttle = 0) => A.direct(state({ inCar: true, speed, throttle })).engine;
	let previousGear = 0;
	for (let speed = 0; speed <= 4600; speed += 50) {
		const e = engine(speed, 1);
		assert.ok(e.frequency >= 40 && e.frequency <= 200, `${speed}: ${e.frequency}`);
		assert.ok(e.gear >= previousGear);
		previousGear = e.gear;
	}
	assert.strictEqual(previousGear, A.Gears.length - 2);
	assert.ok(engine(600).frequency > engine(0).frequency + 50);
	assert.ok(engine(700).frequency < engine(640).frequency, 'vites yükselince devir düşer');
	assert.ok(engine(1000, 1).gain > engine(1000, 0).gain);
	assert.deepStrictEqual(engine(-900), engine(900));
});

test('lastik ve siren: yalnızca gerektiğinde, uzaklığa göre', () => {
	assert.strictEqual(A.direct(state({ inCar: true, skid: 100 })).skid, 0);
	assert.ok(A.direct(state({ inCar: true, skid: 700 })).skid > 0.5);
	assert.strictEqual(A.direct(state({ skid: 900 })).skid, 0, 'yayayken kayma sesi yok');
	const siren = (sirens, wanted = 2) => A.direct(state({ wanted, sirens })).siren;
	assert.strictEqual(siren([]), 0);
	assert.strictEqual(siren([20000]), 0);
	assert.ok(siren([1000]) > siren([5000]));
	assert.ok(Math.abs(siren([8000, 900]) - siren([900])) < 1e-9, 'en yakın araç');
	assert.strictEqual(siren([500], 0), 0);
});

test('müzik: her bölümde kesintisiz ölçüler, makul notalar, kovalamaca daha hızlı', () => {
	for (const mode of ['menu', 'cruise', 'chase']) {
		for (let bar = 0; bar < 16; bar++) {
			const sounds = [];
			for (let s = 0; s < 16; s++) sounds.push(...A.pattern(mode, bar * 16 + s));
			assert.ok(sounds.some((n) => n.kind === 'pad') && sounds.some((n) => n.kind === 'bass') && sounds.some((n) => n.kind === 'arp'), `${mode} ölçü ${bar}`);
			assert.strictEqual(sounds.some((n) => n.kind === 'kick'), mode !== 'menu');
			assert.strictEqual(sounds.some((n) => n.kind === 'lead'), mode === 'cruise' && bar % 8 >= 4, `${mode} ölçü ${bar}`);
			for (const n of sounds) {
				assert.ok(n.length >= 1 && n.length <= 16 && n.level > 0 && n.level <= 1);
				if (n.midi) assert.ok(n.midi >= 30 && n.midi <= 90, `${mode} ${n.kind} ${n.midi}`);
				else assert.ok(['kick', 'snare', 'hat'].includes(n.kind), n.kind);
			}
		}
	}
	assert.ok(A.Songs.chase.bpm > A.Songs.cruise.bpm && A.Songs.cruise.bpm > A.Songs.menu.bpm);
});
