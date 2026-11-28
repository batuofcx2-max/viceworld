// Oturum akışı testleri. Üç görev, dokunmatik denetimler üzerinden bir otomatik pilotla baştan sona oynanır.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/assets/logic.js');
const missions = require('../app/assets/missions.js');
const R = require('../app/assets/roads.js');
const { GameSession } = require('../app/assets/session.js');

const memory = () => ({
	data: null,
	fail: false,
	load() { return this.data; },
	save(text) { if (this.fail) return false; this.data = text; return true; },
});

// seed sabittir: trafik ve polis her çalıştırmada aynı davranır.
function make(storage = memory(), options = {}) {
	const logs = [];
	const session = new GameSession({ missions, storage, log: (m) => logs.push(m), seed: 1, ...options });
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
	// Yoldan taşmış araç en yakın yola bağlanır.
	if (!lines.some((c) => Math.abs(p.x - c) <= 700 || Math.abs(p.y - c) <= 700)) p = R.snapToRoad(p.x, p.y);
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

// Verilen şeride geçilirse önümüzdeki 2,2 saniyede yol açık mı?
function laneFree(session, { a, ux, uy, length, here, side, offset, speed }) {
	const car = session.car;
	const yaw = (Math.atan2(uy, ux) * 180) / Math.PI;
	const ahead = (o) => (o.x - car.x) * ux + (o.y - car.y) * uy > 150;
	const vehicles = session.traffic.cars.concat(session.police.cars.map((u) => u.car)).filter(ahead);
	const peds = session.traffic.peds.filter(ahead);
	for (let t = 0.1; t <= 2.2; t += 0.15) {
		const along = Math.min(here + Math.max(speed, 700) * t, length + 300);
		const lateral = side + L.clamp(offset - side, -500 * t, 500 * t);
		const mine = L.carObstacles({ x: a.x + ux * along - uy * lateral, y: a.y + uy * along + ux * lateral, yaw });
		for (const o of vehicles) {
			const theirs = L.carObstacles({ x: o.x + o.vx * t, y: o.y + o.vy * t, yaw: o.yaw });
			if (mine.some((m) => theirs.some((n) => Math.hypot(m.x - n.x, m.y - n.y) < m.r + n.r + 40))) return false;
		}
		if (peds.some((p) => mine.some((m) => Math.hypot(m.x - p.x - p.vx * t, m.y - p.y - p.vy * t) < m.r + 80))) return false;
	}
	return true;
}

// Önümüzdeki kırmızı veya sarı ışığın kavşağına uzaklık (yoksa null).
function redAhead(session, ux, uy) {
	const car = session.car;
	const axis = Math.abs(ux) > Math.abs(uy) ? 'x' : 'y';
	const across = axis === 'x' ? car.y : car.x;
	const line = R.lines.findIndex((c) => Math.abs(across - c) < 700);
	if (line < 0) return null;
	for (let k = 0; k < R.lines.length; k++) {
		const node = axis === 'x' ? { i: k, j: line } : { i: line, j: k };
		const distance = ((axis === 'x' ? R.lines[k] - car.x : R.lines[k] - car.y)) * Math.sign(axis === 'x' ? ux : uy) - 1100;
		if (distance > -100 && distance < 2600 && R.lightState(node.i, node.j, axis, session.time) !== 'green') return Math.max(distance, 0);
	}
	return null;
}

// Gidilen doğrultuda verilen süre içinde bir araçla veya yayayla yolların kesişip kesişmeyeceği.
function danger(session, horizon) {
	const car = session.car;
	const yaw = L.toRad(car.yaw);
	const speed = Math.max(L.forwardSpeed(car), 250);
	const vehicles = session.traffic.cars.concat(session.police.cars.map((u) => u.car))
		.filter((o) => (o.x - car.x) * Math.cos(yaw) + (o.y - car.y) * Math.sin(yaw) > 150);
	const peds = session.traffic.peds.filter((p) => (p.x - car.x) * Math.cos(yaw) + (p.y - car.y) * Math.sin(yaw) > 150);
	for (let t = 0; t <= horizon; t += 0.1) {
		const x = car.x + Math.cos(yaw) * speed * t;
		const y = car.y + Math.sin(yaw) * speed * t;
		const mine = L.carObstacles({ x, y, yaw: car.yaw });
		for (const o of vehicles) {
			const theirs = L.carObstacles({ x: o.x + o.vx * t, y: o.y + o.vy * t, yaw: o.yaw });
			if (mine.some((a) => theirs.some((b) => Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r + 60))) return true;
		}
		for (const p of peds) {
			if (mine.some((a) => Math.hypot(a.x - p.x - p.vx * t, a.y - p.y - p.vy * t) < a.r + 80)) return true;
		}
	}
	return false;
}

// Hedef daireye (veya koşul sağlanana) kadar sürer; sürenin kaç saniye tuttuğunu döndürür.
function driveTo(session, target, done, limit = 120, careful = false) {
	assert.ok(session.inCar, 'araçta olmalı');
	const path = route(session.car, target);
	let leg = 1;
	let seconds = 0;
	let stuck = 0;
	let reverse = 0;
	let waited = 0;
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
		// Dikkatli sürücü sağ şeritten gider, önü kapalıysa yandaki şeritten geçer, hedefe yaklaşırken ortaya döner.
		let lane = 0;
		let free = true;
		if (careful) {
			const here = L.clamp((car.x - a.x) * ux + (car.y - a.y) * uy, 0, length);
			const side = (car.y - a.y) * ux - (car.x - a.x) * uy;
			const ending = leg < path.length - 1 ? 1 : L.clamp((length - along) / 1500, 0, 1);
			const options = [350, 0, -350].map((offset) => offset * ending);
			const chosen = options.find((offset) => laneFree(session, { a, ux, uy, length, here, side, offset, speed }));
			free = chosen !== undefined;
			lane = free ? chosen : options[0];
		}
		const aim = { x: a.x + ux * along - uy * lane, y: a.y + uy * along + ux * lane };
		const error = L.wrapDeg((Math.atan2(aim.y - car.y, aim.x - car.x) * 180) / Math.PI - car.yaw);
		const left = Math.hypot(b.x - car.x, b.y - car.y);
		let wanted = leg < path.length - 1 ? Math.sqrt(750 ** 2 + 2 * 800 * Math.max(left - 900, 0)) : Math.sqrt(500 ** 2 + 2 * 700 * left);
		wanted = Math.min(wanted, 2400);
		if (Math.abs(error) > 45) wanted = Math.min(wanted, 550);
		// Uzun süre beklenirse (karşılıklı bekleme) çok yavaş ilerlenir.
		// Yarışta kırmızıda durulmaz ama kavşağa yavaşlayıp daha uzağı gözleyerek girilir.
		const red = careful ? redAhead(session, ux, uy) : null;
		if (red !== null) wanted = Math.min(wanted, Math.sqrt(900 ** 2 + 2 * 700 * red));
		let wait = careful && danger(session, free && red === null ? 0.5 : 1.6);
		waited = wait ? waited + Step : Math.max(waited - Step * 4, 0);
		if (waited > 8) {
			wait = false;
			wanted = Math.min(wanted, 200);
		}
		if (wait) wanted = 0;
		stuck = Math.abs(speed) < 60 && !wait ? stuck + Step : 0;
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
			hold(session, FingerBrake, 'brake', speed > wanted + 220 || (wait && speed > 60));
			stick(session, L.clamp(error / 28, -1, 1), 0);
		}
		return false;
	});
	release(session);
	assert.ok(finished, `sürerek ulaşılamadı: ${JSON.stringify(target)} (${Math.round(session.car.x)}, ${Math.round(session.car.y)})`);
	return seconds;
}

function stop(session) {
	hold(session, FingerGas, 'gas', false);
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

// Üç görevi baştan sona oynar; arada oyunu kapatıp "Devam et" ile sürdürür.
function playAll(options, careful) {
	let { session, storage, logs } = make(memory(), options);
	const drive = (target, done) => driveTo(session, target, done, 150, careful);
	const allLogs = [logs];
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
	run(session, 3, () => {
		const wait = careful && danger(session, 1.4);
		hold(session, FingerGas, 'gas', !wait);
		hold(session, FingerBrake, 'brake', wait && L.forwardSpeed(session.car) > 60);
		return false;
	});
	release(session);
	session.onBackground();
	const saved = { x: session.car.x, y: session.car.y };
	({ session, logs } = make(storage, options));
	allLogs.push(logs);
	assert.ok(session.hasSave());
	assert.ok(session.continueGame().ok);
	assert.ok(session.inCar);
	assert.ok(Math.hypot(session.car.x - saved.x, session.car.y - saved.y) < 1);
	assert.strictEqual(session.book.active().objectiveIndex, 1);

	const delivery = goalOf('m01_eve_donus', 1);
	drive(delivery, reached(session, 'm01_eve_donus', 1));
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
		times.push(drive(goalOf('m02_zaman_dar', index), reached(session, 'm02_zaman_dar', index)));
	}
	assert.strictEqual(session.money, 4000, `süreler: ${times.map((t) => t.toFixed(1))}`);

	// 3. görev (yarış): başlangıç parkın ortasında.
	const park = startOf('y01_korfez_turu');
	const curb = { x: park.x, y: L.City.roadCenter(4) };
	drive(curb, () => Math.hypot(session.car.x - curb.x, session.car.y - curb.y) < 600);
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
		laps.push(drive(goalOf('y01_korfez_turu', index), reached(session, 'y01_korfez_turu', index)));
	}
	assert.strictEqual(session.money, 7000, `süreler: ${laps.map((t) => t.toFixed(1))}`);
	assert.strictEqual(session.hud().title, 'Tüm görevler tamamlandı');
	assert.strictEqual(session.hud().money, '$ 7.000');
	assert.deepStrictEqual(session.markers().filter((m) => m.kind !== 'safe'), []);
	return { session, times, laps, logs: allLogs.flat() };
}

test('tam oyun: üç görev baştan sona, arada kaydet-kapat-devam et', () => {
	// Görev mantığı trafiksiz sınanır; trafikli oyun aşağıdaki sınamadadır.
	const { times, laps } = playAll({ npc: false }, false);
	// Süre sınırlarının payı: en yavaş etap bile sınırın en az %25 altında.
	[[times, 'm02_zaman_dar'], [laps, 'y01_korfez_turu']].forEach(([list, id]) => {
		list.forEach((seconds, i) => assert.ok(seconds < goalOf(id, i + 1).timeLimit * 0.75, `${id} etap ${i + 1}: ${seconds.toFixed(1)} sn`));
	});
	console.log(`# zamanlı etaplar (sn): ${times.map((t) => t.toFixed(1)).join(', ')} | yarış etapları (sn): ${laps.map((t) => t.toFixed(1)).join(', ')}`);
});

test('tam oyun: trafik ve polis açıkken de üç görev tamamlanabilir', () => {
	const seeds = process.env.SEED ? process.env.SEED.split(',').map(Number) : [11, 22, 33];
	for (const seed of seeds) {
		const { session, times, laps, logs } = playAll({ seed }, true);
		assert.ok(session.traffic.cars.length > 0 && session.traffic.peds.length > 0);
		const count = (prefix) => logs.filter((m) => m.startsWith(prefix)).length;
		console.log(`# trafik tohumu ${seed}: zamanlı ${times.map((t) => t.toFixed(0)).join('/')} sn, yarış ${laps.map((t) => t.toFixed(0)).join('/')} sn, suç ${count('Crime')}, yakalanma ${count('Arrested')}`);
	}
});

// ---------------------------------------------------------------- Aşama 2
const startedWithMission = (options) => {
	const made = make(memory(), options);
	made.session.newGame();
	made.session.update(Step);
	return made;
};

test('yakalanma: ceza kesilir, görev iptal olur, karakol önünde devam edilir', () => {
	const { session, storage, logs } = startedWithMission();
	walkTo(session, startOf('m01_eve_donus'), 300);
	tap(session, 'interact');
	assert.strictEqual(session.book.active().id, 'm01_eve_donus');
	session.money = 1000;
	session.police.crime('ped', session.hero);
	session.update(Step);
	assert.strictEqual(session.hud().wanted, 1);
	assert.ok(session.markers().some((m) => m.kind === 'safe'), 'güvenli ev işareti');
	const done = run(session, 60, () => logs.some((m) => m.startsWith('Arrested')));
	assert.ok(done, `yakalanmadı: ${session.police.cars.map((u) => `${Math.round(u.car.x)},${Math.round(u.car.y)}`)}`);
	assert.strictEqual(session.money, 750);
	assert.strictEqual(session.book.active(), null);
	assert.strictEqual(session.book.progressOf('m01_eve_donus').state, L.State.available);
	assert.ok(!session.inCar);
	const station = R.Places.station;
	assert.ok(Math.hypot(session.hero.x - station.player.x, session.hero.y - station.player.y) < 1);
	assert.ok(Math.hypot(session.car.x - station.car.x, session.car.y - station.car.y) < 1);
	const hud = session.hud();
	assert.strictEqual(hud.wanted, 0);
	assert.strictEqual(hud.banner.text, 'YAKALANDIN');
	assert.match(hud.banner.detail, /\$ 250/);
	assert.ok(logs.includes('Arrested level=1 fine=250 money=750 mission=m01_eve_donus'));
	const saved = JSON.parse(storage.data);
	assert.strictEqual(saved.wanted, 0);
	assert.strictEqual(saved.money, 750);
	run(session, 20);
	assert.strictEqual(session.police.cars.length, 0);
	assert.strictEqual(session.flow, 'playing');
	assert.strictEqual(session.hud().banner, null);
});

test('aranma düzeyi kaydedilir; devam edince kovalamaca sürer', () => {
	const first = startedWithMission();
	first.session.police.crime('police', first.session.hero);
	first.session.update(Step);
	first.session.onBackground();
	const saved = JSON.parse(first.storage.data);
	assert.strictEqual(saved.wanted, 4);
	const second = make(first.storage);
	assert.ok(second.session.continueGame().ok);
	assert.strictEqual(second.session.hud().wanted, 2);
	run(second.session, 8);
	assert.ok(second.session.police.cars.length >= 1);
	assert.ok(second.session.audioState().sirens.length >= 1);
});

test('Aşama 1 kaydı (aranma ve GPS alanı yok) sorunsuz yüklenir', () => {
	const storage = memory();
	storage.data = JSON.stringify({
		version: 1, money: 4000, player: { x: -350, y: 3000, z: 0, yaw: 90 }, vehicle: { x: -350, y: 3000, z: 0, yaw: 90 }, hasVehicle: true, inVehicle: true,
		missions: [{ id: 'm01_eve_donus', state: L.State.completed, objectiveIndex: 3, elapsed: 0 }],
	});
	const { session } = make(storage);
	const result = session.continueGame();
	assert.deepStrictEqual(result, { ok: true, note: 'Kayıt yüklendi.' });
	assert.strictEqual(session.money, 4000);
	assert.ok(session.inCar);
	assert.strictEqual(session.hud().wanted, 0);
	assert.strictEqual(session.waypoint, null);
	assert.ok(session.book.canStart('m02_zaman_dar'));
	// Doğan trafik oyuncunun aracıyla üst üste binmez.
	for (const car of session.traffic.cars) assert.ok(Math.hypot(car.x + 350, car.y - 3000) > 1000);
});

test('bozuk aranma ve GPS alanları onarılır', () => {
	const storage = memory();
	const base = { version: 1, money: 0, player: L.City.playerSpawn(), vehicle: L.City.vehicleSpawn(), hasVehicle: true, inVehicle: false, missions: [] };
	storage.data = JSON.stringify({ ...base, wanted: -3, waypoint: { x: 1e9, y: 0 } });
	const { session } = make(storage);
	assert.strictEqual(session.continueGame().note, 'Kayıttaki hatalı veriler onarıldı.');
	assert.strictEqual(session.hud().wanted, 0);
	assert.strictEqual(session.waypoint, null);
	storage.data = JSON.stringify({ ...base, wanted: 99, waypoint: null });
	const again = make(storage).session;
	again.continueGame();
	assert.strictEqual(again.hud().wanted, 5);
});

test('harita ve GPS: haritada hedef koy, rota göster, varınca sil', () => {
	const { session, storage, logs } = startedWithMission({ police: false });
	tap(session, 'map');
	assert.strictEqual(session.flow, 'map');
	const frozen = { x: session.hero.x, time: session.time };
	stick(session, 0, 1);
	run(session, 1);
	assert.strictEqual(session.hero.x, frozen.x);
	assert.strictEqual(session.time, frozen.time);
	release(session);
	const placed = session.toggleWaypoint(40, 7000);
	assert.deepStrictEqual(placed, { x: 0, y: 7000 });
	assert.ok(session.markers().some((m) => m.kind === 'waypoint'));
	assert.ok(session.back(), 'geri tuşu haritayı kapatır');
	assert.strictEqual(session.flow, 'playing');
	assert.deepStrictEqual(JSON.parse(storage.data).waypoint, { x: 0, y: 7000 });
	assert.match(session.hud().gps, /^GPS hedefi: \d+ m/);
	const route = session.route;
	assert.ok(route.length >= 9000 && route.length <= 11000, `${route.length}`);
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	driveTo(session, placed, () => session.waypoint === null, 60, true);
	assert.ok(logs.includes('WaypointReached'));
	assert.strictEqual(session.route, null);
	assert.strictEqual(session.hud().gps, '');
	// Aynı noktaya ikinci dokunuş hedefi siler.
	session.openMap();
	session.toggleWaypoint(7400, 7400);
	assert.ok(session.waypoint);
	session.toggleWaypoint(7500, 7300);
	assert.strictEqual(session.waypoint, null);
	// Görev başlangıcına yakın dokunuş tam işarete oturur.
	assert.deepStrictEqual(session.toggleWaypoint(-3000, -3000), { x: -3700, y: -3700 });
	session.closeMap();
});

test('görev hedefi için rota ve dönüş yönü gösterilir', () => {
	const { session } = startedWithMission({ npc: false });
	walkTo(session, startOf('m01_eve_donus'), 300);
	tap(session, 'interact');
	assert.strictEqual(session.route.target.kind, 'mission');
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	session.update(Step);
	assert.match(session.hud().gps, /^Rota: \d+ m · \d+ m sonra (sağa ↱|sola ↰)$/);
	const goal = goalOf('m01_eve_donus', 1);
	const end = session.route.points[session.route.points.length - 1];
	assert.deepStrictEqual(end, { x: goal.x, y: goal.y });
});

test('çarpışma ve yayaya çarpma suç sayılır, aranma başlar', () => {
	const { session, logs } = startedWithMission();
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	// Önüne duran bir trafik aracı konur ve gazla çarpılır.
	session.traffic.cars.length = 0;
	session.traffic.peds.length = 0;
	session.traffic.manage = 1e9;
	const segment = R.segments.find((g) => g.i === 3 && g.j === 3 && g.d === 1);
	const victim = session.traffic.addCar(segment, 0);
	Object.assign(victim, { x: session.car.x, y: session.car.y + 1300, yaw: 90, mode: 'wreck', vx: 0, vy: 0, speed: 0 });
	const hit = run(session, 6, () => (hold(session, FingerGas, 'gas', true), session.police.level > 0));
	release(session);
	assert.ok(hit, 'çarpışma suç sayılmadı');
	assert.ok(logs.some((m) => /^Crime type=(ram|hardRam) level=1$/.test(m)), logs.filter((m) => m.startsWith('Crime')).join());
	assert.match(session.hud().toast, /Aranıyorsun ★/);
	assert.ok(session.events.some((e) => e.type === 'collision'));
	assert.ok(session.events.some((e) => e.type === 'wanted'));
	// Hızla yayaya çarpmak da suçtur.
	session.police.reset(0);
	session.level = 0;
	session.traffic.cars.length = 0;
	Object.assign(session.car, { x: -350, y: -6000, yaw: 90, vx: 0, vy: 1500, steer: 0 });
	const ped = session.traffic.addPed(3, 3, 100, 0, 0.5);
	Object.assign(ped, { x: -350, y: -5550, state: 'idle', timer: 100 });
	run(session, 1, () => session.police.level > 0);
	assert.strictEqual(ped.state, 'down');
	assert.ok(logs.includes('Crime type=ped level=1'), logs.filter((m) => m.startsWith('Crime')).join());
});

test('park etmiş araca vuran trafik veya polis oyuncunun suçu sayılmaz', () => {
	const { session } = startedWithMission();
	const bump = session.police.addUnit({ x: session.car.x, y: session.car.y - 700, yaw: 90 }, 'leave', 1500);
	session.police.drive = () => {};
	bump.car.vy = 1500;
	run(session, 1, () => ((bump.car.y += bump.car.vy / 60), false));
	assert.strictEqual(session.police.level, 0);
});

test('inerken yandaki araçların üstüne çıkılmaz', () => {
	const { session } = startedWithMission({ police: false });
	walkTo(session, session.car, 330);
	tap(session, 'interact');
	session.traffic.cars.length = 0;
	session.traffic.manage = 1e9;
	const segment = R.segments.find((g) => g.i === 3 && g.j === 2 && g.d === 1);
	const beside = session.traffic.addCar(segment, 0);
	Object.assign(beside, { x: session.car.x + 235, y: session.car.y, yaw: session.car.yaw, mode: 'wreck', vx: 0, vy: 0 });
	tap(session, 'exit');
	assert.ok(!session.inCar);
	// Solda (sürücü tarafı) araç olduğu için sağdan iner.
	assert.ok(session.hero.x < session.car.x - 150, `${session.hero.x} / ${session.car.x}`);
});

test('trafik sayısı günlüğe yazılır ve oturum bitince temizlenir', () => {
	const { session, logs } = startedWithMission();
	run(session, 11);
	const reports = logs.filter((m) => /^Npc cars=\d+ peds=\d+ police=\d+ level=2$/.test(m));
	assert.ok(reports.length >= 3, `${reports.length}`);
	session.toMainMenu();
	assert.strictEqual(session.traffic.cars.length + session.traffic.peds.length + session.police.cars.length, 0);
});
