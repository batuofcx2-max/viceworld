// Oyun kuralları ve fizik testleri:  node --test tests/*.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../app/assets/logic.js');
const missions = require('../app/assets/missions.js');

const near = (a, b, tolerance = 0.001) => Math.abs(a - b) <= tolerance;
const flatWorld = () => L.makeWorld([]);
const wide = { halfExtent: 1e7, minZ: -50, maxZ: 5000 };

// ---------------------------------------------------------------- Dokunmatik
function router(width = 1920, height = 1080, mode = 'foot') {
	const r = new L.TouchRouter();
	r.setScreen(width, height);
	r.setMode(mode);
	return r;
}

test('dokunmatik: ölü bölge', () => {
	assert.deepStrictEqual(L.TouchRouter.deadZone(5, 5, 150, 0.12), { x: 0, y: 0 });
	const full = L.TouchRouter.deadZone(900, 0, 150, 0.12);
	assert.ok(near(full.x, 1) && near(full.y, 0));
	const diagonal = L.TouchRouter.deadZone(300, 300, 150, 0.12);
	assert.ok(near(Math.hypot(diagonal.x, diagonal.y), 1));
	assert.deepStrictEqual(L.TouchRouter.deadZone(10, 10, 0, 0.12), { x: 0, y: 0 });
});

test('dokunmatik: yukarı sürüklemek ileri demektir', () => {
	const r = router(2340);
	r.start(0, 300, 800);
	r.move(0, 300, 500);
	assert.ok(near(r.moveAxis().x, 0) && near(r.moveAxis().y, 1));
	r.end(0);
	assert.strictEqual(r.moveAxis().y, 0);
});

test('dokunmatik: çoklu dokunuş birbirini etkilemez', () => {
	const r = router();
	r.start(0, 250, 850);
	r.move(0, 400, 850);
	const jump = r.center('jump');
	r.start(1, jump.x, jump.y);
	r.start(2, 1300, 300);
	r.move(2, 1350, 280);
	assert.ok(r.moveAxis().x > 0.9);
	assert.ok(r.held('jump'));
	assert.deepStrictEqual(r.consumeLook(), { x: 50, y: -20 });
	assert.strictEqual(r.consumeLook().x, 0);
	r.end(1);
	assert.ok(!r.held('jump'));
	assert.ok(r.moveAxis().x > 0.9);
});

test('dokunmatik: basma olayı bir kez tüketilir', () => {
	const r = router();
	const c = r.center('sprint');
	r.start(3, c.x, c.y);
	assert.ok(r.consume('sprint'));
	assert.ok(!r.consume('sprint'));
	assert.ok(r.held('sprint'));
});

test('dokunmatik: gizli etkileşim düğmesine basılamaz', () => {
	const r = router();
	const c = r.center('interact');
	r.start(0, c.x, c.y);
	assert.ok(!r.held('interact') && !r.consume('interact'));
	r.end(0);
	r.setInteractAvailable(true);
	r.start(0, c.x, c.y);
	assert.ok(r.held('interact'));
	r.setInteractAvailable(false);
	assert.ok(!r.held('interact') && !r.consume('interact'));
});

test('dokunmatik: araç kontrolleri', () => {
	const r = router(1920, 1080, 'car');
	assert.ok(!r.visible('jump') && r.visible('gas') && r.visible('brake'));
	const gas = r.center('gas');
	r.start(0, 300, 800);
	r.move(0, 100, 700);
	r.start(1, gas.x, gas.y);
	assert.ok(near(r.steerAxis(), -1));
	assert.ok(r.held('gas'));
	assert.strictEqual(r.moveAxis().x, 0);
	r.move(0, 305, 800);
	assert.strictEqual(r.steerAxis(), 0);
	r.move(0, 375, 800);
	assert.ok(r.steerAxis() > 0 && r.steerAxis() < 0.5);
});

test('dokunmatik: mod değişimi ve yinelenen parmak kimliği tuşları bırakır', () => {
	const r = router(1920, 1080, 'car');
	const gas = r.center('gas');
	r.start(0, gas.x, gas.y);
	r.setMode('foot');
	assert.ok(!r.held('gas'));
	r.setMode('car');
	r.start(0, gas.x, gas.y);
	r.start(0, 1000, 300);
	assert.ok(!r.held('gas'));
});

test('dokunmatik: farklı ekranlarda düğmeler sığar ve çakışmaz', () => {
	const sizes = [[1440, 1080], [1728, 1080], [1920, 1080], [2340, 1080], [2520, 1080], [1280, 591], [960, 540], [844, 390], [915, 412], [640, 360]];
	for (const [width, height] of sizes) {
		const r = router(width, height);
		r.setInteractAvailable(true);
		for (const mode of ['foot', 'car']) {
			r.setMode(mode);
			const shown = L.buttonNames.filter((name) => r.visible(name));
			shown.forEach((a, i) => {
				const c = r.center(a);
				const radius = r.radius(a);
				assert.ok(c.x - radius >= 0 && c.x + radius <= width && c.y - radius >= 0 && c.y + radius <= height, `${a} ${width}x${height}`);
				// Çubuk alanı ekranın sol alt bölümüdür (x < %45, y > %30).
				assert.ok(c.x - radius > width * 0.45 || c.y + radius <= height * 0.3, `${a} çubuk alanında ${width}x${height}`);
				for (const b of shown.slice(i + 1)) {
					const d = r.center(b);
					assert.ok(Math.hypot(c.x - d.x, c.y - d.y) >= radius + r.radius(b), `${a}/${b} ${mode} ${width}x${height}`);
				}
			});
			const stick = r.stickCenter();
			assert.ok(stick.x - r.stickRadius >= 0 && stick.y + r.stickRadius <= height);
		}
	}
});

// ---------------------------------------------------------------- Görevler
const sample = () => [
	{
		id: 'a', reward: 100, prerequisite: '', startX: 0, startY: 0,
		objectives: [
			{ type: 'enter_vehicle', x: 0, y: 0, radius: 0, timeLimit: 0 },
			{ type: 'drive_to', x: 1000, y: 0, radius: 100, timeLimit: 10 },
			{ type: 'reach_foot', x: 1000, y: 500, radius: 100, timeLimit: 0 },
		],
	},
	{ id: 'b', reward: 200, prerequisite: 'a', startX: 0, startY: 0, objectives: [{ type: 'reach_foot', x: 0, y: 0, radius: 100, timeLimit: 0 }] },
];
const book = () => {
	const b = new L.MissionBook();
	assert.strictEqual(b.load(sample()), '');
	return b;
};

test('görev: hatalı veri reddedilir', () => {
	const cases = [
		() => [],
		() => { const d = sample(); d[1].id = 'a'; return d; },
		() => { const d = sample(); d[1].prerequisite = 'yok'; return d; },
		() => { const d = sample(); d[0].prerequisite = 'b'; return d; },
		() => { const d = sample(); d[0].objectives[1].radius = 0; return d; },
		() => { const d = sample(); d[0].reward = -1; return d; },
		() => { const d = sample(); d[0].objectives = []; return d; },
		() => { const d = sample(); d[0].startX = NaN; return d; },
	];
	for (const make of cases) assert.notStrictEqual(new L.MissionBook().load(make()), '');
	assert.ok(L.parseMissions({ version: 2, missions: [] }).error);
	assert.ok(L.parseMissions({ version: 1, missions: [{ id: 'x' }] }).error);
	assert.ok(L.parseMissions({ version: 1, missions: [{ id: 'x', start: { x: 0, y: 0 }, objectives: [{ type: 'uç' }] }] }).error);
});

test('görev: tam akış, kilit açma ve tek seferlik ödül', () => {
	const b = book();
	assert.ok(b.canStart('a') && !b.canStart('b'));
	assert.ok(b.start('a') && !b.start('a'));
	const p = { x: 0, y: 0, inVehicle: false };
	assert.strictEqual(b.update(p, 0.1).event, null);
	p.inVehicle = true;
	assert.strictEqual(b.update(p, 0.1).event, 'objective');
	Object.assign(p, { x: 1000, inVehicle: false });
	assert.strictEqual(b.update(p, 0.1).event, null);
	p.inVehicle = true;
	assert.strictEqual(b.update(p, 0.1).event, 'objective');
	p.y = 500;
	assert.strictEqual(b.update(p, 0.1).event, null);
	p.inVehicle = false;
	assert.deepStrictEqual(b.update(p, 0.1), { event: 'completed', id: 'a', reward: 100 });
	assert.strictEqual(b.update(p, 0.1).event, null);
	assert.ok(b.canStart('b') && !b.canStart('a'));
});

test('görev: süre dolunca başarısız olur ve yeniden denenir', () => {
	const b = book();
	b.start('a');
	const p = { x: 0, y: 0, inVehicle: true };
	b.update(p, 0.1);
	let steps = 0;
	let event = null;
	while (!event && steps < 1000) {
		event = b.update(p, 0.5).event;
		steps++;
	}
	assert.strictEqual(event, 'failed');
	assert.strictEqual(steps, 21);
	assert.ok(b.canStart('a'));
});

test('görev: aşırı veya geçersiz zaman adımı sınırlanır', () => {
	const b = book();
	b.start('a');
	const p = { x: 0, y: 0, inVehicle: true };
	b.update(p, 0.1);
	assert.strictEqual(b.update(p, 3600).event, null);
	assert.ok(near(b.active().elapsed, 0.5));
	b.update(p, -5);
	b.update(p, NaN);
	assert.ok(near(b.active().elapsed, 0.5));
});

test('görev: ilerleme kaydedilip yüklenir, bozuk kayıt onarılır', () => {
	const b = book();
	b.start('a');
	b.update({ x: 0, y: 0, inVehicle: true }, 0.1);
	b.update({ x: 0, y: 0, inVehicle: true }, 0.3);
	const loaded = book();
	loaded.import(JSON.parse(JSON.stringify(b.export())));
	assert.strictEqual(loaded.active().id, 'a');
	assert.strictEqual(loaded.active().objectiveIndex, 1);
	assert.ok(near(loaded.active().elapsed, 0.3));
	loaded.import([{ id: 'b', state: 3 }]);
	assert.strictEqual(loaded.progressOf('b').state, L.State.locked);
	loaded.import([{ id: 'a', state: 2, objectiveIndex: 99 }]);
	assert.strictEqual(loaded.progressOf('a').state, L.State.available);
	loaded.import([{ id: 'silinmis', state: 3 }, null]);
	assert.strictEqual(loaded.progressOf('a').state, L.State.available);
	loaded.import([{ id: 'a', state: 3 }, { id: 'b', state: 2, objectiveIndex: 0, elapsed: -4 }]);
	assert.strictEqual(loaded.active().id, 'b');
	assert.strictEqual(loaded.active().elapsed, 0);
});

test('görev: yön ve mesafe metni', () => {
	assert.strictEqual(L.heading(0, { x: 0, y: 0 }, { x: 100, y: 0 }), 'İleride');
	assert.strictEqual(L.heading(0, { x: 0, y: 0 }, { x: 0, y: 100 }), 'Sağda');
	assert.strictEqual(L.heading(0, { x: 0, y: 0 }, { x: 0, y: -100 }), 'Solda');
	assert.strictEqual(L.heading(0, { x: 0, y: 0 }, { x: -100, y: 0 }), 'Arkada');
	assert.strictEqual(L.heading(450, { x: 0, y: 0 }, { x: 0, y: 100 }), 'İleride');
	assert.strictEqual(L.describeTarget(0, { x: 0, y: 0 }, { x: 12000, y: 0 }), '120 m | İleride');
	assert.strictEqual(L.describeTarget(0, { x: 0, y: 0 }, { x: 0, y: 123000 }), '1.2 km | Sağda');
	assert.strictEqual(L.typeLabel('timed'), 'Zamanlı Görev');
	assert.strictEqual(L.typeLabel('?'), 'Görev');
});

// ---------------------------------------------------------------- Kayıt
const goodSave = () => ({ version: 1, money: 5000, player: { x: 100, y: 200, z: 0, yaw: 90 }, vehicle: L.City.vehicleSpawn(), hasVehicle: true, inVehicle: false, missions: [] });

test('kayıt: geçerli veri değişmez, bozuk veri onarılır', () => {
	const ok = goodSave();
	assert.strictEqual(L.sanitizeSave(ok, L.City.limits()), 'ok');
	assert.deepStrictEqual(ok, goodSave());
	const bad = { ...goodSave(), money: -50, player: { x: null, y: 0, z: 0, yaw: 0 }, vehicle: { x: 0, y: 0, z: -100000, yaw: 0 } };
	assert.strictEqual(L.sanitizeSave(bad, L.City.limits()), 'repaired');
	assert.strictEqual(bad.money, 0);
	assert.deepStrictEqual(bad.player, L.City.playerSpawn());
	assert.deepStrictEqual(bad.vehicle, L.City.vehicleSpawn());
	const noCar = { ...goodSave(), hasVehicle: false, inVehicle: true };
	assert.strictEqual(L.sanitizeSave(noCar, L.City.limits()), 'repaired');
	assert.strictEqual(noCar.inVehicle, false);
});

test('kayıt: sürüm denetimi ve para sınırı', () => {
	assert.strictEqual(L.sanitizeSave({ ...goodSave(), version: 2 }, L.City.limits()), 'incompatible');
	assert.strictEqual(L.sanitizeSave(null, L.City.limits()), 'incompatible');
	assert.strictEqual(L.addMoney(0, 1500), 1500);
	assert.strictEqual(L.addMoney(100, -5), 100);
	assert.strictEqual(L.addMoney(L.Save.maxMoney - 1, 100), L.Save.maxMoney);
	assert.strictEqual(L.addMoney(-10, 5), 5);
});

// ---------------------------------------------------------------- Şehir
test('şehir: yerleşim C++ sürümüyle parça parça aynı', () => {
	const paints = ['ground', 'road', 'laneMark', 'sidewalk', 'grass', 'towerBlue', 'towerSand', 'towerWhite', 'towerPink', 'glass', 'roof', 'palmTrunk', 'palmLeaf', 'containerRed', 'containerTeal', 'barrier'];
	const rows = fs.readFileSync(path.join(__dirname, 'fixtures', 'city_2026.csv'), 'utf8').trim().split('\n').slice(1);
	const pieces = L.City.generate(2026);
	assert.strictEqual(pieces.length, rows.length);
	rows.forEach((row, i) => {
		const [paint, x, y, z, sx, sy, sz, yaw, solid] = row.split(',').map(Number);
		const p = pieces[i];
		assert.strictEqual(p.paint, paints[paint], `parça ${i}`);
		assert.strictEqual(p.solid ? 1 : 0, solid, `parça ${i}`);
		for (const [a, b] of [[p.x, x], [p.y, y], [p.z, z], [p.sx, sx], [p.sy, sy], [p.sz, sz], [p.yaw, yaw]]) assert.ok(near(a, b, 0.05), `parça ${i}: ${a} != ${b}`);
	});
});

test('şehir: 200 tohumda yollar ve doğuş noktaları açık', () => {
	for (let seed = 0; seed < 200; seed++) {
		const pieces = L.City.generate(seed);
		for (const p of pieces) {
			if (!p.solid || p.paint === 'ground') continue;
			const overlaps = (minX, minY, maxX, maxY) => p.x + p.sx / 2 > minX + 0.01 && p.x - p.sx / 2 < maxX - 0.01 && p.y + p.sy / 2 > minY + 0.01 && p.y - p.sy / 2 < maxY - 0.01;
			for (let i = 0; i <= L.City.blocks; i++) {
				const c = L.City.roadCenter(i);
				const h = L.City.roadWidth / 2;
				const e = L.City.halfExtent;
				assert.ok(!overlaps(c - h, -e, c + h, e) && !overlaps(-e, c - h, e, c + h), `tohum ${seed}: ${p.paint} yolda`);
			}
		}
		const world = L.makeWorld(pieces);
		const hero = L.City.playerSpawn();
		const car = L.City.vehicleSpawn();
		assert.ok(world.isFree(hero.x, hero.y, 200) && world.isFree(car.x, car.y, 330) && L.City.isOnRoad(car.x, car.y), `tohum ${seed}`);
	}
});

test('şehir: görev noktaları açık ve sürüş hedefleri yolda', () => {
	const world = L.makeWorld(L.City.generate(2026));
	for (const mission of missions.missions) {
		assert.ok(world.isFree(mission.start.x, mission.start.y, 200), mission.id);
		for (const goal of mission.objectives) {
			if (goal.type === 'enter_vehicle') continue;
			const drive = goal.type === 'drive_to';
			assert.ok(world.isFree(goal.x, goal.y, drive ? 300 : 150), `${mission.id} ${goal.text}`);
			if (drive) assert.ok(L.City.isOnRoad(goal.x, goal.y), `${mission.id} ${goal.text}`);
		}
	}
});

// ---------------------------------------------------------------- Karakter fiziği
const idle = { moveX: 0, moveY: 0, sprint: false, jump: false };
function walk(hero, input, seconds, yaw, world, limits = wide, obstacles) {
	for (let t = 0; t < seconds - 1e-9; t += 1 / 60) L.stepHero(hero, input, yaw, 1 / 60, world, limits, obstacles);
}

test('karakter: yürüme ve koşma hızı, bakış yönüne göre ileri', () => {
	const hero = L.createHero({ x: 0, y: 0, z: 0, yaw: 0 });
	walk(hero, { ...idle, moveY: 1 }, 2, 90, flatWorld());
	assert.ok(near(Math.hypot(hero.vx, hero.vy), L.Hero.jog, 1));
	assert.ok(hero.y > 700 && Math.abs(hero.x) < 1);
	assert.ok(near(hero.yaw, 90, 0.5));
	walk(hero, { ...idle, moveY: 1, sprint: true }, 1, 90, flatWorld());
	assert.ok(near(Math.hypot(hero.vx, hero.vy), L.Hero.sprint, 1));
	walk(hero, idle, 1, 90, flatWorld());
	assert.ok(Math.hypot(hero.vx, hero.vy) < 1);
});

test('karakter: zıplama yaklaşık 1,4 m yükselir ve yere iner', () => {
	const hero = L.createHero({ x: 0, y: 0, z: 0, yaw: 0 });
	L.stepHero(hero, { ...idle, jump: true }, 0, 1 / 60, flatWorld(), wide);
	let top = 0;
	for (let i = 0; i < 120; i++) {
		L.stepHero(hero, idle, 0, 1 / 60, flatWorld(), wide);
		top = Math.max(top, hero.z);
	}
	assert.ok(top > 120 && top < 150, `${top}`);
	assert.ok(hero.onGround && hero.z === 0);
});

test('karakter: bina, bariyer ve araç içinden geçemez', () => {
	const world = L.makeWorld([{ solid: true, x: 600, y: 0, z: 500, sx: 400, sy: 400, sz: 1000 }]);
	const hero = L.createHero({ x: 0, y: 0, z: 0, yaw: 0 });
	walk(hero, { ...idle, moveY: 1, sprint: true }, 3, 0, world);
	assert.ok(hero.x <= 400 - L.Hero.radius + 0.5, `${hero.x}`);
	const city = L.makeWorld(L.City.generate(2026));
	const runner = L.createHero({ x: 0, y: 0, z: 0, yaw: 0 });
	walk(runner, { ...idle, moveY: 1, sprint: true }, 60, 0, city, L.City.limits());
	assert.ok(runner.x <= L.City.limits().halfExtent + 0.5);
	const car = L.createCar({ x: 800, y: 0, yaw: 90 });
	const walker = L.createHero({ x: 0, y: 0, z: 0, yaw: 0 });
	walk(walker, { ...idle, moveY: 1 }, 3, 0, flatWorld(), wide, L.carObstacles(car));
	assert.ok(walker.x < 800 - 100 && walker.x > 500, `${walker.x}`);
});

// ---------------------------------------------------------------- Araç fiziği
const pedal = { throttle: 0, brake: 0, steer: 0, handbrake: false };
function drive(car, input, seconds, world = flatWorld(), limits = wide) {
	let hit = false;
	for (let t = 0; t < seconds - 1e-9; t += 1 / 60) hit = L.stepCar(car, input, 1 / 60, world, limits) || hit;
	return hit;
}

test('araç: hızlanma, en yüksek hız, fren ve geri vites', () => {
	const car = L.createCar({ x: 0, y: 0, yaw: 0 });
	drive(car, { ...pedal, throttle: 1 }, 3);
	const after3 = L.speedKmh(car);
	assert.ok(after3 > 60 && after3 < 110, `3 sn: ${after3}`);
	drive(car, { ...pedal, throttle: 1 }, 30);
	assert.ok(L.speedKmh(car) > 120 && L.speedKmh(car) < 160, `tepe: ${L.speedKmh(car)}`);
	drive(car, { ...pedal, brake: 1 }, 2.2);
	assert.ok(L.speedKmh(car) < 5 || L.forwardSpeed(car) < 0);
	drive(car, { ...pedal, brake: 1 }, 4);
	assert.ok(L.forwardSpeed(car) < -900 && L.forwardSpeed(car) >= -L.Car.maxReverse - 1);
	drive(car, { ...pedal, throttle: 1 }, 1);
	assert.ok(L.forwardSpeed(car) > -100);
});

test('araç: direksiyon sağa pozitif, el freni savurur, boşta durur', () => {
	const car = L.createCar({ x: 0, y: 0, yaw: 0 });
	drive(car, { ...pedal, throttle: 0.6 }, 2);
	drive(car, { ...pedal, throttle: 0.6, steer: 1 }, 0.8);
	assert.ok(car.yaw > 20 && car.y > 0, `${car.yaw} ${car.y}`);
	const left = L.createCar({ x: 0, y: 0, yaw: 0 });
	drive(left, { ...pedal, throttle: 0.6 }, 2);
	drive(left, { ...pedal, throttle: 0.6, steer: -1 }, 0.8);
	assert.ok(left.yaw < -20);
	const still = L.createCar({ x: 0, y: 0, yaw: 0 });
	drive(still, { ...pedal, steer: 1 }, 2);
	assert.strictEqual(still.yaw, 0);
	drive(car, pedal, 20);
	assert.ok(L.speedKmh(car) < 1);
});

test('araç: binaya çarpınca içine girmez', () => {
	const wall = L.makeWorld([{ solid: true, x: 3000, y: 0, z: 500, sx: 400, sy: 4000, sz: 1000 }]);
	const car = L.createCar({ x: 0, y: 0, yaw: 0 });
	const hit = drive(car, { ...pedal, throttle: 1 }, 6, wall);
	assert.ok(hit);
	assert.ok(car.x + 135 + L.Car.radius <= 2800 + 5, `${car.x}`);
});

test('araç: iniş yalnızca yavaşken ve boş noktaya', () => {
	assert.ok(L.canExit(0) && L.canExit(9.9) && !L.canExit(10.5) && !L.canExit(-40));
	const car = L.createCar({ x: 0, y: 0, yaw: 0 });
	assert.deepStrictEqual(L.findExitSpot(car, flatWorld(), wide), { x: 0, y: -230 });
	const blockedLeft = L.makeWorld([{ solid: true, x: 0, y: -300, z: 100, sx: 800, sy: 300, sz: 200 }]);
	assert.deepStrictEqual(L.findExitSpot(car, blockedLeft, wide), { x: 0, y: 230 });
	const boxed = L.makeWorld([
		{ solid: true, x: 0, y: -300, z: 100, sx: 900, sy: 300, sz: 200 }, { solid: true, x: 0, y: 300, z: 100, sx: 900, sy: 300, sz: 200 },
		{ solid: true, x: -430, y: 0, z: 100, sx: 300, sy: 300, sz: 200 }, { solid: true, x: 430, y: 0, z: 100, sx: 300, sy: 300, sz: 200 },
	]);
	assert.strictEqual(L.findExitSpot(car, boxed, wide), null);
});

test('kamera: araya bina girerse öne çekilir', () => {
	const open = L.followCamera({ x: 0, y: 0, z: 160 }, 0, -10, 400, 0, flatWorld());
	assert.ok(near(open.eye.x, -400 * Math.cos(L.toRad(-10)), 0.5) && open.eye.z > 160);
	const wall = L.makeWorld([{ solid: true, x: -300, y: 0, z: 500, sx: 200, sy: 600, sz: 1000 }]);
	const blocked = L.followCamera({ x: 0, y: 0, z: 160 }, 0, -10, 400, 0, wall);
	assert.ok(blocked.eye.x > -200, `${blocked.eye.x}`);
});

module.exports = { missions };
