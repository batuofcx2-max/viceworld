// Oturum akışı testleri. Üç görev, dokunmatik denetimler üzerinden bir otomatik pilotla baştan sona oynanır.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/assets/logic.js');
const missions = require('../app/assets/missions.js');
const { GameSession } = require('../app/assets/session.js');

const memory = () => ({
	data: null,
	fail: false,
	load() { return this.data; },
	save(text) { if (this.fail) return false; this.data = text; return true; },
});

function make(storage = memory()) {
	const logs = [];
	const session = new GameSession({ missions, storage, log: (m) => logs.push(m) });
	session.router.setScreen(1920, 1080);
	return { session, storage, logs };
}

const Step = 1 / 60;
function run(session, seconds, each) {
	for (let t = 0; t < seconds - 1e-9; t += Step) {
		if (each && each() === true) return true;
		session.update(Step);
	}
	return false;
}

// ---- Parmak benzetimi ----
const FingerStick = 1;
const FingerGas = 2;
const FingerBrake = 3;
const FingerTap = 4;
function tap(session, button) {
	const c = session.router.center(button);
	assert.ok(session.router.visible(button), `${button} görünmüyor`);
	session.router.start(FingerTap, c.x, c.y);
	session.update(Step);
	session.router.end(FingerTap);
}
function hold(session, finger, button, on) {
	const active = session.router.pointers.has(finger);
	if (on && !active) {
		const c = session.router.center(button);
		session.router.start(finger, c.x, c.y);
	} else if (!on && active) {
		session.router.end(finger);
	}
}
function stick(session, x, y) {
	const r = session.router;
	const cx = 260 * r.scale;
	const cy = r.height - 250 * r.scale;
	if (!r.pointers.has(FingerStick)) r.start(FingerStick, cx, cy);
	r.move(FingerStick, cx + x * r.stickRadius, cy - y * r.stickRadius);
}
const release = (session) => session.router.releaseAll();

function walkTo(session, target, reach) {
	assert.ok(!session.inCar, 'yaya olmalı');
	const done = run(session, 60, () => {
		const dx = target.x - session.hero.x;
		const dy = target.y - session.hero.y;
		if (Math.hypot(dx, dy) <= reach) return true;
		session.camera.yaw = (Math.atan2(dy, dx) * 180) / Math.PI;
		stick(session, 0, 1);
		return false;
	});
	release(session);
	assert.ok(done, `yürüyerek ulaşılamadı: ${JSON.stringify(target)} (${Math.round(session.hero.x)}, ${Math.round(session.hero.y)})`);
}

// Yol ağı üzerinde kavşaktan kavşağa en kısa rota.
const lines = Array.from({ length: L.City.blocks + 1 }, (_, i) => L.City.roadCenter(i));
function attach(p) {
	const out = [];
	const add = (x, y) => out.push({ x, y });
	const span = (v) => [Math.max(...lines.filter((c) => c <= v + 1)), Math.min(...lines.filter((c) => c >= v - 1))].filter(Number.isFinite);
	for (const c of lines) {
		if (Math.abs(p.x - c) <= 700) for (const y of span(p.y)) add(c, y);
		if (Math.abs(p.y - c) <= 700) for (const x of span(p.x)) add(x, c);
	}
	assert.ok(out.length, `yolda değil: ${Math.round(p.x)},${Math.round(p.y)}`);
	return out;
}
function route(from, to) {
	const key = (p) => `${p.x},${p.y}`;
	const dist = new Map();
	const previous = new Map();
	const open = [];
	for (const node of attach(from)) {
		dist.set(key(node), Math.abs(node.x - from.x) + Math.abs(node.y - from.y));
		open.push(node);
	}
	while (open.length) {
		open.sort((a, b) => dist.get(key(a)) - dist.get(key(b)));
		const node = open.shift();
		const i = lines.indexOf(node.x);
		const j = lines.indexOf(node.y);
		for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			if (lines[i + di] === undefined || lines[j + dj] === undefined) continue;
			const next = { x: lines[i + di], y: lines[j + dj] };
			const d = dist.get(key(node)) + L.City.pitch;
			if (!dist.has(key(next)) || d < dist.get(key(next))) {
				dist.set(key(next), d);
				previous.set(key(next), node);
				open.push(next);
			}
		}
	}
	let best = null;
	for (const node of attach(to)) {
		const total = dist.get(key(node)) + Math.abs(node.x - to.x) + Math.abs(node.y - to.y);
		if (!best || total < best.total) best = { node, total };
	}
	const path = [to];
	for (let node = best.node; node; node = previous.get(key(node))) path.unshift(node);
	path.unshift({ x: from.x, y: from.y });
	// Aynı doğrultudaki ara noktalar ve üst üste binenler atılır.
	for (let i = 1; i + 1 < path.length;) {
		const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
		const straight = (Math.abs(a.x - b.x) < 701 && Math.abs(b.x - c.x) < 701) || (Math.abs(a.y - b.y) < 701 && Math.abs(b.y - c.y) < 701);
		const between = Math.hypot(a.x - b.x, a.y - b.y) + Math.hypot(b.x - c.x, b.y - c.y) <= Math.hypot(a.x - c.x, a.y - c.y) + 200;
		if (Math.hypot(a.x - b.x, a.y - b.y) < 750 || (straight && between)) path.splice(i, 1);
		else i++;
	}
	return path;
}

// Hedef daireye (veya koşul sağlanana) kadar sürer; sürenin kaç saniye tuttuğunu döndürür.
function driveTo(session, target, done, limit = 120) {
	assert.ok(session.inCar, 'araçta olmalı');
	const path = route(session.car, target);
	let leg = 1;
	let seconds = 0;
	let stuck = 0;
	let reverse = 0;
	const finished = run(session, limit, () => {
		seconds += Step;
		if (done()) return true;
		const car = session.car;
		while (leg < path.length - 1 && Math.hypot(path[leg].x - car.x, path[leg].y - car.y) < 850) leg++;
		const a = path[leg - 1];
		const b = path[leg];
		const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
		const ux = (b.x - a.x) / length;
		const uy = (b.y - a.y) / length;
		const speed = L.forwardSpeed(car);
		const along = L.clamp((car.x - a.x) * ux + (car.y - a.y) * uy + 700 + Math.abs(speed) * 0.35, 0, length);
		const error = L.wrapDeg((Math.atan2(a.y + uy * along - car.y, a.x + ux * along - car.x) * 180) / Math.PI - car.yaw);
		const left = Math.hypot(b.x - car.x, b.y - car.y);
		let wanted = leg < path.length - 1 ? Math.sqrt(750 ** 2 + 2 * 800 * Math.max(left - 900, 0)) : Math.sqrt(500 ** 2 + 2 * 700 * left);
		wanted = Math.min(wanted, 2400);
		if (Math.abs(error) > 45) wanted = Math.min(wanted, 550);
		stuck = Math.abs(speed) < 60 ? stuck + Step : 0;
		if (stuck > 1.5) {
			reverse = 1.2;
			stuck = 0;
		}
		if (reverse > 0) {
			reverse -= Step;
			hold(session, FingerGas, 'gas', false);
			hold(session, FingerBrake, 'brake', true);
			stick(session, error > 0 ? -1 : 1, 0);
		} else {
			hold(session, FingerGas, 'gas', speed < wanted - 80);
			hold(session, FingerBrake, 'brake', speed > wanted + 220);
			stick(session, L.clamp(error / 28, -1, 1), 0);
		}
		return false;
	});
	release(session);
	assert.ok(finished, `sürerek ulaşılamadı: ${JSON.stringify(target)} (${Math.round(session.car.x)}, ${Math.round(session.car.y)})`);
	return seconds;
}

function stop(session) {
	const done = run(session, 20, () => {
		if (L.speedKmh(session.car) < 5) return true;
		hold(session, FingerBrake, 'brake', L.forwardSpeed(session.car) > 0);
		hold(session, FingerGas, 'gas', L.forwardSpeed(session.car) < 0);
		return false;
	});
	release(session);
	assert.ok(done);
}

const startOf = (id) => {
	const m = missions.missions.find((x) => x.id === id);
	return m.start;
};
const goalOf = (id, index) => missions.missions.find((x) => x.id === id).objectives[index];
const reached = (session, id, index) => () => {
	const p = session.book.progressOf(id);
	return p.state === L.State.completed || p.objectiveIndex > index || p.state === L.State.available;
};

test('yeni oyun: başlangıç durumu, HUD ve ilk kayıt', () => {
	const { session, storage, logs } = make();
	assert.strictEqual(session.error, '');
	assert.strictEqual(session.flow, 'menu');
	assert.ok(!session.hasSave());
	assert.ok(session.newGame());
	assert.ok(session.hasSave() && storage.data.includes('"version":1'));
	session.update(Step);
	const hud = session.hud();
	assert.strictEqual(hud.money, '$ 0');
	assert.strictEqual(hud.title, 'Yeni Ana Görev: Eve Dönüş');
	assert.strictEqual(hud.objective, "Sarı işarete git ve BAŞLA'ya dokun.");
	assert.match(hud.detail, /^29 m \| /);
	assert.deepStrictEqual(session.markers(), [{ kind: 'start', x: -3700, y: -3700, radius: 220 }]);
	assert.strictEqual(hud.interact, '');
	assert.ok(logs.includes('SessionStarted continue=0 money=0'));
});

test('devam et: kayıt yoksa, bozuksa veya sürümü farklıysa açıklama verir', () => {
	const { session, storage } = make();
	assert.deepStrictEqual(session.continueGame(), { ok: false, note: 'Kayıt bulunamadı.' });
	storage.data = '{bozuk';
	assert.strictEqual(session.continueGame().note, 'Kayıt dosyası bozuk, yüklenemedi.');
	storage.data = JSON.stringify({ version: 99 });
	assert.match(session.continueGame().note, /farklı bir sürüme/);
	assert.strictEqual(session.flow, 'menu');
	storage.data = JSON.stringify({ version: 1, money: -5, player: null, hasVehicle: true, vehicle: null, inVehicle: false, missions: 'x' });
	assert.strictEqual(session.continueGame().note, 'Kayıttaki hatalı veriler onarıldı.');
	assert.strictEqual(session.money, 0);
	assert.strictEqual(session.hero.x, L.City.playerSpawn().x);
});

test('kayıt yazılamazsa oturum kapatılmaz', () => {
	const { session, storage } = make();
	session.newGame();
	storage.fail = true;
	assert.ok(!session.save());
	assert.strictEqual(session.hud().toast, 'Kayıt başarısız!');
	assert.ok(!session.toMainMenu());
	assert.strictEqual(session.flow, 'playing');
	storage.fail = false;
	assert.ok(session.toMainMenu());
	assert.strictEqual(session.flow, 'menu');
});

test('duraklatma, geri tuşu, arka plan ve otomatik kayıt', () => {
	const { session, storage, logs } = make();
	session.newGame();
	tap(session, 'pause');
	assert.strictEqual(session.flow, 'paused');
	const where = { ...session.hero };
	stick(session, 0, 1);
	run(session, 1);
	assert.strictEqual(session.hero.x, where.x);
	assert.ok(session.back());
	assert.strictEqual(session.flow, 'playing');
	assert.ok(session.back());
	assert.strictEqual(session.flow, 'paused');
	session.resume();
	logs.length = 0;
	run(session, 61);
	assert.strictEqual(logs.filter((m) => m.startsWith('Saved')).length, 1);
	storage.data = null;
	session.onBackground();
	assert.ok(storage.data && session.flow === 'paused');
	session.toMainMenu();
	assert.ok(!session.back());
});

test('araçtan yalnızca yavaşken inilir; kamera değişir', () => {
	const { session } = make();
	session.newGame();
	walkTo(session, session.car, 330);
	assert.strictEqual(session.hud().interact, 'BİN');
	tap(session, 'interact');
	assert.ok(session.inCar);
	tap(session, 'camera');
	assert.ok(session.view().insideCar);
	tap(session, 'camera');
	assert.ok(!session.view().insideCar);
	run(session, 2, () => (hold(session, FingerGas, 'gas', true), false));
	assert.ok(L.speedKmh(session.car) > 30);
	tap(session, 'exit');
	assert.ok(session.inCar);
	assert.strictEqual(session.hud().toast, 'Önce yavaşla');
	release(session);
	stop(session);
	tap(session, 'exit');
	assert.ok(!session.inCar);
	assert.ok(session.world.isFree(session.hero.x, session.hero.y, 34));
});

test('zamanlı görev süre dolunca başarısız olur', () => {
	const { session, logs } = make();
	session.newGame();
	session.book.import([{ id: 'm01_eve_donus', state: L.State.completed }]);
	assert.ok(session.book.start('m02_zaman_dar'));
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	run(session, 80);
	assert.ok(logs.includes('MissionFailed id=m02_zaman_dar'));
	assert.strictEqual(session.book.progressOf('m02_zaman_dar').state, L.State.available);
});

test('tam oyun: üç görev baştan sona, arada kaydet-kapat-devam et', () => {
	let { session, storage, logs } = make();
	session.newGame();

	// 1. görev
	walkTo(session, startOf('m01_eve_donus'), 300);
	assert.strictEqual(session.hud().interact, 'BAŞLA');
	assert.match(session.hud().objective, /Beş yıl sonra/);
	tap(session, 'interact');
	assert.strictEqual(session.book.active().id, 'm01_eve_donus');
	assert.deepStrictEqual(session.markers()[0].kind, 'vehicle');
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	session.update(Step);
	assert.strictEqual(session.book.active().objectiveIndex, 1);
	assert.match(session.hud().title, /^Ana Görev: Eve Dönüş$/);

	// Yolun ortasında oyunu kapatıp yeniden aç.
	run(session, 3, () => (hold(session, FingerGas, 'gas', true), false));
	release(session);
	session.onBackground();
	const saved = { x: session.car.x, y: session.car.y };
	({ session, logs } = make(storage));
	assert.ok(session.hasSave());
	assert.ok(session.continueGame().ok);
	assert.ok(session.inCar);
	assert.ok(Math.hypot(session.car.x - saved.x, session.car.y - saved.y) < 1);
	assert.strictEqual(session.book.active().objectiveIndex, 1);

	const delivery = goalOf('m01_eve_donus', 1);
	driveTo(session, delivery, reached(session, 'm01_eve_donus', 1));
	stop(session);
	tap(session, 'exit');
	assert.ok(!session.inCar);
	walkTo(session, goalOf('m01_eve_donus', 2), 200);
	session.update(Step);
	assert.strictEqual(session.money, 1500);
	assert.ok(logs.includes('MissionCompleted id=m01_eve_donus reward=1500 money=1500'));

	// 2. görev (zamanlı)
	walkTo(session, startOf('m02_zaman_dar'), 300);
	tap(session, 'interact');
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	session.update(Step);
	const times = [];
	for (let index = 1; index <= 3; index++) {
		times.push(driveTo(session, goalOf('m02_zaman_dar', index), reached(session, 'm02_zaman_dar', index)));
	}
	assert.strictEqual(session.money, 4000, `süreler: ${times.map((t) => t.toFixed(1))}`);

	// 3. görev (yarış): başlangıç parkın ortasında.
	const park = startOf('y01_korfez_turu');
	const curb = { x: park.x, y: L.City.roadCenter(4) };
	driveTo(session, curb, () => Math.hypot(session.car.x - curb.x, session.car.y - curb.y) < 600);
	stop(session);
	tap(session, 'exit');
	walkTo(session, park, 300);
	tap(session, 'interact');
	assert.strictEqual(session.book.active().id, 'y01_korfez_turu');
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	session.update(Step);
	const laps = [];
	for (let index = 1; index <= 4; index++) {
		laps.push(driveTo(session, goalOf('y01_korfez_turu', index), reached(session, 'y01_korfez_turu', index)));
	}
	assert.strictEqual(session.money, 7000, `süreler: ${laps.map((t) => t.toFixed(1))}`);
	assert.strictEqual(session.hud().title, 'Tüm görevler tamamlandı');
	assert.strictEqual(session.hud().money, '$ 7.000');
	assert.deepStrictEqual(session.markers(), []);
	// Süre sınırlarının payı: en yavaş etap bile sınırın en az %25 altında.
	[[times, 'm02_zaman_dar'], [laps, 'y01_korfez_turu']].forEach(([list, id]) => {
		list.forEach((seconds, i) => assert.ok(seconds < goalOf(id, i + 1).timeLimit * 0.75, `${id} etap ${i + 1}: ${seconds.toFixed(1)} sn`));
	});
	console.log(`# zamanlı etaplar (sn): ${times.map((t) => t.toFixed(1)).join(', ')} | yarış etapları (sn): ${laps.map((t) => t.toFixed(1)).join(', ')}`);
});
