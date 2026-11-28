// Polis ve aranma testleri.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/assets/logic.js');
const R = require('../app/assets/roads.js');
const T = require('../app/assets/traffic.js');
const P = require('../app/assets/police.js');

const H = 1 / 60;
const world = L.makeWorld(L.City.generate(2026).concat(R.placePieces()));
const limits = L.City.limits();

const police = (seed = 3) => new P.PoliceSystem({ world, limits, seed });
function player(x, y, extra = {}) {
	return { x, y, vx: 0, vy: 0, speed: 0, inCar: false, yaw: 0, ...extra };
}
// Polis ile oyuncuyu birlikte yürütür; araç temaslarını da çözer.
function simulate(system, who, seconds, options = {}) {
	const events = [];
	const impacts = [];
	let time = 0;
	for (; time < seconds - 1e-9; time += H) {
		if (options.move) options.move(who, H);
		const ctx = {
			player: who, view: { x: who.x, y: who.y, fx: 1, fy: 0 }, events,
			vehicles: system.cars.map((u) => u.car).concat(who.inCar ? [who] : []),
			blocked: (x, y, r) => system.cars.some((u) => Math.hypot(u.car.x - x, u.car.y - y) < r),
			clear: () => {},
		};
		system.step(H, ctx);
		const items = system.cars.map((u) => ({ body: u.car, mass: 1800, tag: 'police' }));
		if (who.inCar) items.push({ body: { x: who.x, y: who.y, yaw: who.yaw, vx: who.vx, vy: who.vy }, mass: 1500, tag: 'player' });
		for (const hit of T.collide(items)) {
			if (hit.a.tag === 'player' || hit.b.tag === 'player') {
				const police_ = hit.a.tag === 'police' ? hit.approachA : hit.approachB;
				const mine = hit.a.tag === 'player' ? hit.approachA : hit.approachB;
				impacts.push({ police: police_, mine, impact: hit.impact });
			}
		}
		if (options.until && options.until(events)) break;
	}
	return { events, impacts, time };
}

test('aranma: suç puanları yıldız düzeyini belirler, aynı olay tekrar sayılmaz', () => {
	const s = police();
	assert.strictEqual(s.level, 0);
	assert.strictEqual(s.crime('ram', { x: 0, y: 0 }, 'car:1').level, 1);
	assert.strictEqual(s.crime('ram', { x: 0, y: 0 }, 'car:1'), null, 'bekleme süresi');
	assert.strictEqual(s.heat, 1);
	assert.strictEqual(s.crime('police', { x: 0, y: 0 }, 'police:1').level, 2);
	assert.strictEqual(s.heat, 5);
	s.clear();
	assert.strictEqual(s.crime('police', { x: 0, y: 0 }).level, 2, 'polise çarpmak en az iki yıldız');
	s.clear();
	assert.strictEqual(s.crime('ped', { x: 0, y: 0 }).level, 1);
	assert.strictEqual(s.crime('ped', { x: 0, y: 0 }).level, 2);
	assert.strictEqual(s.crime('ped', { x: 0, y: 0 }).level, 3);
	for (let i = 0; i < 40; i++) s.crime('police', { x: 0, y: 0 });
	assert.strictEqual(s.level, 5);
	assert.strictEqual(s.heat, L.Save.maxHeat);
	assert.deepStrictEqual([0, 1, 3, 4, 7, 8, 13, 19, 25].map(P.levelFor), [0, 1, 1, 2, 2, 3, 4, 5, 5]);
	s.enabled = false;
	assert.strictEqual(s.crime('police', { x: 0, y: 0 }), null);
	assert.strictEqual(s.level, 0);
});

test('polis: düzeye göre araç sayısı, araçlar uzakta ve yolda doğar', () => {
	for (const [heat, count] of [[1, 1], [4, 2], [8, 3], [13, 4], [19, 5]]) {
		const s = police(heat);
		s.reset(heat);
		// Hızlı hareket eden oyuncu yakalanamaz; yalnızca doğurma ölçülür.
		const who = player(0, 3000, { speed: 1000 });
		const born = [];
		const add = s.addUnit.bind(s);
		s.addUnit = (pose, mode, speed) => {
			born.push({ d: Math.hypot(pose.x - who.x, pose.y - who.y), road: L.City.isOnRoad(pose.x, pose.y), mode });
			return add(pose, mode, speed);
		};
		simulate(s, who, 16);
		assert.strictEqual(s.cars.filter((u) => u.mode === 'pursue').length, count, `heat ${heat}`);
		assert.ok(born.every((b) => b.d >= P.Police.spawnMin - 1 && b.road), JSON.stringify(born));
	}
});

test('polis: yaya veya araçta duran oyuncuya yetişip yakalar, şiddetli çarpmaz', () => {
	const results = [];
	const rnd = L.makeRandom(17);
	for (let n = 0; n < 24; n++) {
		const segment = R.segments[rnd.next() % R.segments.length];
		const p = R.pointAt(segment.piece, rnd.range(500, 5500));
		const inCar = n % 2 === 0;
		const s = police(100 + n);
		s.crime('ped', p);
		const who = player(p.x, p.y, { inCar, yaw: p.yaw });
		const run = simulate(s, who, 60, { until: (events) => events.some((e) => e.type === 'arrest') });
		const arrest = run.events.find((e) => e.type === 'arrest');
		assert.ok(arrest, `deneme ${n} (${inCar ? 'araç' : 'yaya'}) ${Math.round(p.x)},${Math.round(p.y)}: yakalanmadı; ${JSON.stringify(s.cars.map((u) => [Math.round(u.car.x), Math.round(u.car.y), u.mode]))} ${run.events.map((e) => e.type)}`);
		assert.strictEqual(arrest.level, 1);
		results.push(run.time);
		const worst = Math.max(0, ...run.impacts.map((i) => i.police));
		assert.ok(worst < 700, `deneme ${n}: polis sert çarptı ${worst}`);
		assert.ok(run.impacts.every((i) => i.mine < 100), 'duran oyuncunun suçu sayılmamalı');
	}
	console.log(`# yakalama süreleri (sn): en kısa ${Math.min(...results).toFixed(1)}, en uzun ${Math.max(...results).toFixed(1)}, ortalama ${(results.reduce((a, b) => a + b) / results.length).toFixed(1)}`);
});

test('polis: kaldırımda veya blok içinde saklanmayan yaya da yakalanır', () => {
	// Meydan ortası (yoldan görünür alan) ve park.
	for (const [x, y, seed] of [[-3700, -3700, 1], [-11100, 11100, 2], [-6900, 2000, 3]]) {
		const s = police(seed);
		s.crime('police', { x, y });
		const run = simulate(s, player(x, y), 60, { until: (e) => e.some((i) => i.type === 'arrest' || i.type === 'escaped') });
		assert.ok(run.events.some((e) => e.type === 'arrest'), `${x},${y}: ${run.events.map((e) => e.type)} ${JSON.stringify(s.cars.map((u) => [Math.round(u.car.x), Math.round(u.car.y)]))}`);
	}
});

test('polis: hızlı hareket eden oyuncu yakalanmaz', () => {
	const s = police(5);
	s.crime('police', { x: 0, y: 0 });
	const who = player(0, -20000, { inCar: true, vy: 1500, speed: 1500, yaw: 90 });
	const run = simulate(s, who, 25, { move: (p, h) => { p.y += p.vy * h; if (p.y > 20000 || p.y < -20000) p.vy *= -1; } });
	assert.ok(!run.events.some((e) => e.type === 'arrest'));
});

test('kaçış: görülmeden yeterince süre geçerse aranma biter', () => {
	const s = police(7);
	s.crime('ped', { x: 0, y: 0 });
	s.enabled = true;
	// Polis araçları hiç doğamazsa kimse görmez.
	s.spawnChaser = () => false;
	const run = simulate(s, player(0, 0), P.Police.escape[1] - 0.5);
	assert.strictEqual(s.level, 1);
	assert.ok(s.searching);
	assert.ok(!run.events.length);
	const rest = simulate(s, player(0, 0), 1);
	assert.deepStrictEqual(rest.events.map((e) => e.type), ['escaped']);
	assert.strictEqual(rest.events[0].safe, false);
	assert.strictEqual(s.level, 0);
});

test('kaçış: güvenli evde görülmeden beklemek aranmayı siler', () => {
	const home = R.Places.safehouse;
	const s = police(9);
	s.crime('police', { x: home.x, y: 0 });
	s.spawnChaser = () => false;
	// Garajın kuzeyindeki yolda duran polis içeriyi göremez.
	const watcher = s.addUnit({ x: home.x, y: 350, yaw: 180 }, 'block');
	assert.ok(!s.sees(watcher, { x: home.x, y: home.y }));
	const run = simulate(s, player(home.x, home.y), P.Police.safeTime + 0.5);
	assert.ok(run.events.some((e) => e.type === 'escaped' && e.safe), run.events.map((e) => e.type).join());
	assert.strictEqual(s.level, 0);
	assert.ok(run.time <= P.Police.safeTime + 0.5);
});

test('kaçış: güvenli evde olsa da polis görüyorsa süre işlemez', () => {
	const home = R.Places.safehouse;
	const s = police(10);
	s.crime('ped', { x: home.x, y: home.y });
	s.spawnChaser = () => false;
	// Garajın açık tarafında (güney) duran araç içeriyi görür.
	const watcher = s.addUnit({ x: home.x, y: 3600, yaw: -90 }, 'block');
	assert.ok(s.sees(watcher, home));
	simulate(s, player(home.x, home.y, { speed: 900 }), P.Police.safeTime + 2);
	assert.strictEqual(s.level, 1);
	assert.strictEqual(s.safe, 0);
});

test('barikat: üç yıldızda hızlı giden oyuncunun önüne, yolu kesecek şekilde kurulur', () => {
	const s = police(11);
	s.crime('police', { x: 0, y: -15000 });
	s.crime('police', { x: 0, y: -15000 });
	assert.strictEqual(s.level, 3);
	const who = player(0, -15000, { inCar: true, vy: 1400, speed: 1400, yaw: 90 });
	const run = simulate(s, who, 12, { until: (e) => e.some((i) => i.type === 'roadblock'), move: (p, h) => (p.y += p.vy * h) });
	const block = run.events.find((e) => e.type === 'roadblock');
	assert.ok(block, 'barikat kurulmadı');
	assert.ok(block.y - who.y >= P.Police.roadblockMin - 100, `${block.y - who.y}`);
	assert.ok(Math.abs(block.x) < 1);
	const units = s.cars.filter((u) => u.mode === 'block');
	assert.strictEqual(units.length, 2);
	for (const unit of units) assert.ok(Math.abs(Math.abs(L.wrapDeg(unit.car.yaw)) - 180) < 1 || Math.abs(unit.car.yaw) < 1, `yola dik değil ${unit.car.yaw}`);
	// İki araç yolun ortasını kapatır; kaldırımdan geçiş mümkündür.
	const covered = units.flatMap((u) => T.circlesOf(u.car).map((c) => [c.x - c.r, c.x + c.r])).sort((a, b) => a[0] - b[0]);
	assert.ok(covered[0][0] < -400 && covered[covered.length - 1][1] > 400, JSON.stringify(covered));
});

test('barikat: iki yıldızda veya yavaş giderken kurulmaz', () => {
	const s = police(12);
	s.crime('police', { x: 0, y: -15000 });
	const who = player(0, -15000, { inCar: true, vy: 1400, speed: 1400, yaw: 90 });
	const run = simulate(s, who, 10, { move: (p, h) => (p.y += p.vy * h) });
	assert.ok(!run.events.some((e) => e.type === 'roadblock'));
});

test('polis: aranma bitince araçlar uzaklaşıp kaybolur', () => {
	const s = police(13);
	s.crime('police', { x: 0, y: 0 });
	simulate(s, player(0, 3000, { speed: 900 }), 12);
	assert.ok(s.cars.length >= 1);
	s.clear();
	assert.ok(s.cars.every((u) => u.mode === 'leave'));
	simulate(s, player(0, 3000), 30);
	assert.strictEqual(s.cars.length, 0);
});
