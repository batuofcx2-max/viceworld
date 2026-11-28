// Yol ağı, trafik ve yaya testleri.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/assets/logic.js');
const R = require('../app/assets/roads.js');
const T = require('../app/assets/traffic.js');

const H = 1 / 60;
const near = (a, b, tolerance = 0.5) => Math.abs(a - b) <= tolerance;
const pieces = L.City.generate(2026).concat(R.placePieces());
const world = L.makeWorld(pieces);
const limits = L.City.limits();
const circles = T.circlesOf;

function system(seed = 7, level = 3) {
	const s = new T.TrafficSystem({ world, limits, seed });
	s.setDensity(level);
	return s;
}
function context(extra = {}) {
	return { time: 0, player: { x: 0, y: 0 }, view: { x: 0, y: 0, fx: 1, fy: 0 }, hero: null, others: [], events: [], ...extra };
}
const parked = (x, y, yaw, tag = 'parked') => ({ x, y, yaw, vx: 0, vy: 0, tag });
const overlap = (a, b) => {
	let deepest = 0;
	for (const p of circles(a)) for (const q of circles(b)) deepest = Math.max(deepest, p.r + q.r - Math.hypot(p.x - q.x, p.y - q.y));
	return deepest;
};

// ---------------------------------------------------------------- Yol ağı
test('yol: şerit, kavşak ve sonraki şerit kesintisiz birleşir (sağdan trafik)', () => {
	let checked = 0;
	for (const segment of R.segments) {
		const end = R.pointAt(segment.piece, segment.piece.length);
		const start = R.pointAt(segment.piece, 0);
		const f = R.Dirs[segment.d];
		const right = R.Dirs[R.rightOf(segment.d)];
		const node = R.node(segment.i, segment.j);
		// Şerit, yol çizgisinin sürüş yönüne göre sağındadır.
		assert.ok(near((start.x - node.x) * right.x + (start.y - node.y) * right.y, R.LaneOffset));
		assert.ok(near(Math.abs(L.wrapDeg(start.yaw - f.yaw)), 0));
		const next = R.step(segment.i, segment.j, segment.d);
		for (const to of [segment.d, R.rightOf(segment.d), R.leftOf(segment.d)]) {
			const after = R.step(next.i, next.j, to);
			if (!R.inGrid(after.i, after.j)) continue;
			const junction = R.junctionPiece(next.i, next.j, segment.d, to);
			const a = R.pointAt(junction, 0);
			const b = R.pointAt(junction, junction.length);
			const out = R.pointAt(R.segmentPiece(next.i, next.j, to), 0);
			assert.ok(near(a.x, end.x) && near(a.y, end.y), 'giriş');
			assert.ok(near(b.x, out.x) && near(b.y, out.y), 'çıkış');
			assert.ok(near(Math.abs(L.wrapDeg(a.yaw - end.yaw)), 0) && near(Math.abs(L.wrapDeg(b.yaw - out.yaw)), 0), 'yön');
			// Yay boyunca adım adım konum sıçraması yok, yön yumuşak.
			let previous = a;
			for (let s = 50; s <= junction.length; s += 50) {
				const p = R.pointAt(junction, s);
				assert.ok(Math.hypot(p.x - previous.x, p.y - previous.y) <= 51);
				assert.ok(Math.abs(L.wrapDeg(p.yaw - previous.yaw)) <= 12);
				previous = p;
			}
			checked++;
		}
	}
	assert.ok(checked > 350, `${checked}`);
});

test('yol: ışıklar iki yönde birden yeşil olmaz, her yön sırayla yeşil görür', () => {
	for (const [i, j] of [[1, 1], [2, 3], [0, 3], [6, 5]]) {
		const seen = new Set();
		for (let t = 0; t < R.Light.cycle * 2; t += 0.1) {
			const x = R.lightState(i, j, 'x', t);
			const y = R.lightState(i, j, 'y', t);
			assert.ok(x === 'red' || y === 'red', `${i},${j} t=${t}: ${x}/${y}`);
			seen.add(x + y);
		}
		for (const state of ['greenred', 'yellowred', 'redgreen', 'redyellow', 'redred']) assert.ok(seen.has(state), state);
	}
	// Köşe kavşaklarında ışık yok.
	assert.strictEqual(R.lightState(0, 0, 'x', 20), 'green');
	assert.ok(!R.hasLight(6, 6) && R.hasLight(0, 1));
});

test('yol: rota yalnızca yollardan geçer ve en kısadır', () => {
	const rnd = L.makeRandom(5);
	for (let n = 0; n < 300; n++) {
		const a = R.segments[rnd.next() % R.segments.length];
		const b = R.segments[rnd.next() % R.segments.length];
		const from = R.pointAt(a.piece, rnd.range(0, a.piece.length));
		const to = R.pointAt(b.piece, rnd.range(0, b.piece.length));
		const found = R.route(from, to);
		assert.ok(found.points.length >= 2);
		for (let i = 1; i < found.points.length; i++) {
			const p = found.points[i - 1];
			const q = found.points[i];
			for (let t = 0; t <= 1; t += 0.05) assert.ok(L.City.isOnRoad(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t), `yol dışı ${JSON.stringify([p, q])}`);
		}
		// Izgarada en kısa yol en fazla iki şerit kaymasıyla Manhattan uzaklığıdır (aynı şeritteki dolanmalar hariç).
		const manhattan = Math.abs(from.x - to.x) + Math.abs(from.y - to.y);
		assert.ok(found.length >= Math.hypot(from.x - to.x, from.y - to.y) - 1);
		assert.ok(found.length <= manhattan + 2 * L.City.pitch + 1500, `${found.length} / ${manhattan}`);
	}
	const straight = R.route({ x: 0, y: -2200 }, { x: 0, y: 12000 });
	assert.ok(near(straight.length, 14200, 5), `${straight.length}`);
	assert.strictEqual(straight.points.length, 2);
});

test('yol: bir sonraki dönüş yönü ve uzaklığı doğru', () => {
	// +x yönünde giderken +y'ye sapmak sağa dönüştür.
	const right = R.nextTurn(R.route({ x: -5000, y: 0 }, { x: 0, y: 5000 }).points);
	assert.strictEqual(right.side, 'right');
	assert.ok(near(right.distance, 5000, 50), `${right.distance}`);
	const left = R.nextTurn(R.route({ x: -5000, y: 0 }, { x: 0, y: -5000 }).points);
	assert.strictEqual(left.side, 'left');
	assert.strictEqual(R.nextTurn(R.route({ x: 0, y: -2200 }, { x: 0, y: 12000 }).points), null);
});

test('yol: blok içindeki hedef en yakın yola bağlanır, haritada dokunma yola oturur', () => {
	const route = R.route({ x: 0, y: -2200 }, R.Places.safehouse);
	const last = route.points[route.points.length - 1];
	assert.ok(near(last.x, R.Places.safehouse.x) && near(last.y, R.Places.safehouse.y));
	const snapped = R.snapToRoad(-3000, 2500);
	assert.ok(L.City.isOnRoad(snapped.x, snapped.y));
	assert.deepStrictEqual(R.snapToRoad(50, 3000), { x: 0, y: 3000 });
});

test('özel yerler: karakol ve garaj boş alanda, doğuş noktaları serbest', () => {
	const { station, safehouse } = R.Places;
	assert.ok(world.isFree(station.player.x, station.player.y, 40));
	for (const c of circles({ ...station.car })) assert.ok(world.isFree(c.x, c.y, c.r));
	assert.ok(world.isFree(safehouse.x, safehouse.y, 250), 'garaj içi boş');
	// Garaj duvarları yoldan görüşü keser.
	assert.ok(world.rayHit({ x: safehouse.x, y: 0, z: 150 }, { x: safehouse.x, y: safehouse.y, z: 100 }, 150) < 1);
	// Yapılar şehir üreticisinin parçalarıyla çakışmaz.
	const solids = L.City.generate(2026).filter((p) => p.solid && p.paint !== 'ground');
	for (const added of R.placePieces().filter((p) => p.solid)) {
		for (const p of solids) {
			const apart = Math.abs(p.x - added.x) >= (p.sx + added.sx) / 2 || Math.abs(p.y - added.y) >= (p.sy + added.sy) / 2;
			assert.ok(apart, `${added.paint} x ${p.paint}`);
		}
	}
});

// ---------------------------------------------------------------- Trafik
test('trafik: beş dakikada çarpışma, kırmızıda geçiş, bina içi veya kilitlenme yok', () => {
	for (const seed of [7, 99, 2024]) {
		const s = system(seed);
		// Oyuncu şehrin ortasında, trafiğin dışında bir yerde.
		const ctx = context({ player: { x: -3700, y: -3700 }, view: { x: -3700, y: -3700, fx: 1, fy: 0 } });
		s.populate(ctx);
		assert.strictEqual(s.cars.length, 18, `seed ${seed}`);
		const moved = new Map();
		let collisions = 0;
		let wall = 0;
		let redClaims = 0;
		const claimed = new Map();
		const originalClaim = s.claim.bind(s);
		s.claim = (car, node, turn) => {
			if (R.lightState(node.i, node.j, R.axisOf(car.dir), ctx.time) === 'red') redClaims++;
			originalClaim(car, node, turn);
		};
		for (let step = 0; step < 300 / H; step++) {
			ctx.time += H;
			s.step(H, ctx);
			if (step % 6 !== 0) continue;
			for (let a = 0; a < s.cars.length; a++) {
				for (let b = a + 1; b < s.cars.length; b++) if (overlap(s.cars[a], s.cars[b]) > 40) collisions++;
				for (const c of circles(s.cars[a])) if (!world.isFree(c.x, c.y, 80)) wall++;
				const car = s.cars[a];
				const m = moved.get(car.id) || { x: car.x, y: car.y, time: ctx.time };
				if (Math.hypot(car.x - m.x, car.y - m.y) > 500) Object.assign(m, { x: car.x, y: car.y, time: ctx.time });
				else assert.ok(ctx.time - m.time < 60, `seed ${seed}: araç ${car.id} 60 sn'dir kımıldamadı (${Math.round(car.x)}, ${Math.round(car.y)}) ${car.phase} blocked=${car.blocked.toFixed(1)}`);
				moved.set(car.id, m);
				claimed.set(car.id, true);
			}
		}
		assert.strictEqual(wall, 0, `seed ${seed}: bina içinde`);
		assert.strictEqual(collisions, 0, `seed ${seed}: çarpışma`);
		assert.strictEqual(redClaims, 0, `seed ${seed}: kırmızıda kavşak alındı`);
		const speeds = s.cars.reduce((sum, c) => sum + c.speed, 0) / s.cars.length;
		assert.ok(speeds > 200, `ortalama hız ${speeds}`);
		console.log(`# seed ${seed}: ${s.cars.length} araç, ${s.peds.length} yaya, son ortalama hız ${(speeds * 0.036).toFixed(0)} km/s`);
	}
});

test('trafik: yayalar kaldırımda ve geçitte kalır, trafik onları ezmez', () => {
	const s = system(11);
	const ctx = context({ player: { x: -3700, y: -3700 }, view: { x: -3700, y: -3700, fx: 0, fy: 1 } });
	s.populate(ctx);
	assert.strictEqual(s.peds.length, 34);
	let crossings = 0;
	let offRoute = 0;
	const state = new Map();
	for (let step = 0; step < 240 / H; step++) {
		ctx.time += H;
		s.step(H, ctx);
		assert.ok(!ctx.events.some((e) => e.type === 'pedHit'), 'trafik yayaya çarptı');
		if (step % 15 !== 0) continue;
		for (const p of s.peds) {
			assert.ok(world.isFree(p.x, p.y, 20), 'yaya bina içinde');
			if (p.state === 'cross' && state.get(p.id) !== 'cross') crossings++;
			state.set(p.id, p.state);
			if (p.state === 'walk' || p.state === 'idle' || p.state === 'wait') {
				// Yürürken yolun üstünde değil (blok halkasında).
				const onAsphalt = L.City.isOnRoad(p.x, p.y);
				if (onAsphalt) offRoute++;
			}
		}
	}
	assert.ok(crossings >= 10, `karşıya geçiş: ${crossings}`);
	assert.ok(offRoute <= 3, `kaldırım dışı örnek: ${offRoute}`);
});

test('trafik: şeritte park edilmiş araç çarpılmadan yanından geçilir', () => {
	const s = system(3);
	s.enabled = false;
	// Oyuncunun başlangıçtaki aracı güney yönü şeridinde durur.
	const spawn = L.City.vehicleSpawn();
	const ctx = context({ player: spawn, others: [parked(spawn.x, spawn.y, spawn.yaw)] });
	const segment = R.segments.find((g) => g.i === 3 && g.j === 2 && g.d === 1);
	s.enabled = true;
	s.setDensity(0);
	s.manage = 1e9; // yalnızca elle eklenen araç
	const car = s.addCar(segment, 300);
	car.nextDir = 1;
	let deepest = 0;
	let passed = false;
	for (let step = 0; step < 30 / H; step++) {
		ctx.time += H;
		s.step(H, ctx);
		deepest = Math.max(deepest, overlap(car, ctx.others[0]));
		if (car.y > spawn.y + 800) {
			passed = true;
			break;
		}
	}
	assert.ok(passed, `geçemedi: ${Math.round(car.x)}, ${Math.round(car.y)} shift=${car.shift}`);
	assert.strictEqual(deepest, 0, `park etmiş araca değdi: ${deepest}`);
	assert.ok(car.x > -700 && car.x < 0, 'kendi şeridinde kaldı');
});

test('trafik: önüne duran yayayı görünce durur, korna çalar, sonra yanından geçer', () => {
	const s = system(4);
	s.manage = 1e9;
	const segment = R.segments.find((g) => g.i === 3 && g.j === 1 && g.d === 1);
	const car = s.addCar(segment, 200);
	car.nextDir = 1;
	const p = R.pointAt(segment.piece, 3000);
	const ctx = context({ player: { x: p.x, y: p.y }, hero: { x: p.x, y: p.y, vx: 0, vy: 0 } });
	let stoppedAt = null;
	for (let step = 0; step < 8 / H; step++) {
		ctx.time += H;
		s.step(H, ctx);
		for (const c of circles(car)) assert.ok(Math.hypot(c.x - ctx.hero.x, c.y - ctx.hero.y) > c.r + L.Hero.radius, 'yayaya değdi');
		if (car.speed < 5 && stoppedAt === null) stoppedAt = step * H;
	}
	assert.ok(stoppedAt !== null && stoppedAt < 6, 'durmadı');
	assert.ok(ctx.events.some((e) => e.type === 'horn'), 'korna yok');
	let passed = false;
	for (let step = 0; step < 20 / H && !passed; step++) {
		ctx.time += H;
		s.step(H, ctx);
		for (const c of circles(car)) assert.ok(Math.hypot(c.x - ctx.hero.x, c.y - ctx.hero.y) > c.r + L.Hero.radius, 'geçerken değdi');
		passed = car.y > p.y + 700;
	}
	assert.ok(passed, 'yanından geçemedi');
});

test('trafik: sola dönecek araç, karşıdan hızla gelen oyuncuya yol verir', () => {
	const center = R.node(3, 3);
	let start = 0;
	while (!(R.greenElapsed(3, 3, 'y', start) >= 0 && R.greenElapsed(3, 3, 'y', start) < 0.05)) start += 0.01;
	const scene = (withPlayer) => {
		const s = system(8);
		s.manage = 1e9;
		const segment = R.segments.find((g) => g.i === 3 && g.j === 2 && g.d === 1);
		const car = s.addCar(segment, 4600);
		Object.assign(car, { nextDir: 0, speed: 700 });
		// Oyuncu karşı yönden, 15 m/sn ile gelir.
		const hero = { x: center.x + R.LaneOffset, y: center.y + 4000, yaw: -90, vx: 0, vy: -1500, tag: 'player' };
		const ctx = context({ time: start, player: { x: center.x, y: center.y }, others: withPlayer ? [hero] : [] });
		return { s, car, hero, ctx };
	};
	const free = scene(false);
	for (let step = 0; step < 3 / H; step++) {
		free.ctx.time += H;
		free.s.step(H, free.ctx);
	}
	assert.strictEqual(free.car.phase === 'junction' || free.car.dir === 0, true, 'oyuncu yokken dönmeli');

	const { s, car, hero, ctx } = scene(true);
	while (hero.y > center.y - R.Half) {
		hero.y += hero.vy * H;
		ctx.time += H;
		s.step(H, ctx);
		assert.strictEqual(car.phase, 'segment', `oyuncu geçmeden kavşağa girdi (oyuncu y=${Math.round(hero.y)})`);
		assert.strictEqual(overlap(car, hero), 0);
	}
	for (let step = 0; step < 4 / H && car.phase === 'segment'; step++) {
		hero.y += hero.vy * H;
		ctx.time += H;
		s.step(H, ctx);
	}
	assert.strictEqual(car.phase, 'junction', 'oyuncu geçince dönmeli');
});

test('yaya: hızlı gelen oyuncu aracından kaçar; çarpılırsa düşer, kalkıp uzaklaşır', () => {
	const s = system(5);
	s.manage = 1e9;
	const ped = s.addPed(2, 2, 100, 1, 0.5); // meydanın doğu kaldırımı
	const car = { x: ped.x, y: ped.y - 1400, yaw: 90, vx: 0, vy: 900, tag: 'player' };
	const ctx = context({ player: car, others: [car] });
	let fled = false;
	for (let step = 0; step < 1.2 / H; step++) {
		car.y += car.vy * H;
		s.step(H, ctx);
		fled = fled || ped.state === 'flee';
	}
	assert.ok(fled, 'kaçmadı');
	assert.ok(!ctx.events.some((e) => e.type === 'pedHit'), 'yavaş araçtan kaçabilmeliydi');

	const slow = s.addPed(2, 2, 100, 1, 0.2);
	const fast = { x: slow.x, y: slow.y - 500, yaw: 90, vx: 0, vy: 2600, tag: 'player' };
	const hit = context({ player: fast, others: [fast] });
	for (let step = 0; step < 0.4 / H; step++) {
		fast.y += fast.vy * H;
		s.step(H, hit);
	}
	assert.strictEqual(slow.state, 'down');
	const events = hit.events.filter((e) => e.type === 'pedHit');
	assert.strictEqual(events.length, 1);
	assert.ok(events[0].byPlayer);
	fast.y += 1e5;
	for (let step = 0; step < 4.2 / H; step++) s.step(H, hit);
	assert.strictEqual(slow.state, 'flee');
	for (let step = 0; step < 20 / H; step++) s.step(H, hit);
	assert.ok(slow.state === 'walk' || slow.state === 'idle' || slow.state === 'wait', slow.state);
	assert.ok(!L.City.isOnRoad(slow.x, slow.y));
});

test('çarpışma: momentum aktarılır, sivil araç savrulur ve şeride geri döner', () => {
	const s = system(6);
	s.manage = 1e9;
	const segment = R.segments.find((g) => g.i === 3 && g.j === 3 && g.d === 1);
	const car = s.addCar(segment, 3000);
	car.nextDir = 1;
	car.speed = 0;
	car.vx = 0;
	car.vy = 0;
	const player = { x: car.x + 40, y: car.y - 420, yaw: 90, vx: 0, vy: 2000 };
	const events = T.collide([
		{ body: player, mass: 1500, tag: 'player', spin: () => {} },
		{ body: car, mass: 1400, tag: 'civil', spin: (r) => s.knock(car, r) },
	]);
	assert.strictEqual(events.length, 1);
	assert.ok(events[0].impact > 1800 && events[0].approachA > 1800 && Math.abs(events[0].approachB) < 1);
	assert.ok(car.vy > 1100 && car.vy < 1500, `${car.vy}`);
	assert.ok(player.vy < 900 && player.vy > 600, `${player.vy}`);
	assert.ok(overlap(player, car) < 1, 'ayrılmadı');
	assert.strictEqual(car.mode, 'knocked');
	// Toplam momentum korunur.
	assert.ok(near(1500 * player.vy + 1400 * car.vy, 1500 * 2000, 2000));
	player.y -= 1e5;
	const ctx = context({ player: { x: car.x, y: car.y } });
	for (let step = 0; step < 6 / H && car.mode !== 'drive'; step++) s.step(H, ctx);
	assert.strictEqual(car.mode, 'drive');
	for (let step = 0; step < 6 / H; step++) {
		ctx.time += H;
		s.step(H, ctx);
	}
	assert.ok(Math.abs(car.offX) < 30 && car.speed > 200, `offX=${car.offX} speed=${car.speed}`);
});

test('yoğunluk: düzeye göre sayı azalır/artar, oyuncunun dibinde doğmaz', () => {
	const s = system(8);
	const ctx = context({ player: { x: 0, y: 0 }, view: { x: 0, y: 0, fx: 1, fy: 0 } });
	s.populate(ctx);
	assert.ok(s.cars.length === 18 && s.peds.length === 34);
	for (const c of s.cars) assert.ok(Math.hypot(c.x, c.y) >= T.Traffic.startMin);
	s.setDensity(0);
	for (let step = 0; step < 20 / H; step++) {
		ctx.time += H;
		ctx.view.fx = Math.cos(step * H);
		ctx.view.fy = Math.sin(step * H);
		s.step(H, ctx);
	}
	assert.ok(s.cars.length <= 9 && s.peds.length <= 16, `${s.cars.length}/${s.peds.length}`);
	s.setDensity(9);
	assert.strictEqual(s.level, 3);
	const born = [];
	const add = s.addCar.bind(s);
	s.addCar = (segment, at) => {
		const car = add(segment, at);
		born.push(Math.hypot(car.x - ctx.player.x, car.y - ctx.player.y));
		return car;
	};
	for (let step = 0; step < 10 / H; step++) {
		ctx.time += H;
		s.step(H, ctx);
	}
	assert.ok(born.length > 5 && born.every((d) => d >= T.Traffic.spawnMin), `${born.length} ${Math.min(...born)}`);
	assert.ok(s.cars.length >= 16);
	s.enabled = false;
	assert.deepStrictEqual(s.target, { cars: 0, peds: 0 });
});
