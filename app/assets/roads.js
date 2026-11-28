// Yol ağı: şerit geometrisi, trafik ışıkları, rota bulma ve özel yerler.
// Tarayıcıdan bağımsızdır. Birim cm, açılar derece (saat yönü pozitif).
(function (root) {
	'use strict';
	const L = typeof module !== 'undefined' && module.exports ? require('./logic.js') : root.ViceLogic;

	const lines = Array.from({ length: L.City.blocks + 1 }, (_, i) => L.City.roadCenter(i));
	const Last = lines.length - 1;
	// Yön 0: +x, 1: +y, 2: -x, 3: -y. Bir sonraki yön "sağ" (saat yönü) demektir.
	const Dirs = [{ x: 1, y: 0, yaw: 0 }, { x: 0, y: 1, yaw: 90 }, { x: -1, y: 0, yaw: 180 }, { x: 0, y: -1, yaw: -90 }];
	const Half = L.City.roadWidth / 2;
	const LaneOffset = 350;
	const rightOf = (d) => (d + 1) % 4;
	const leftOf = (d) => (d + 3) % 4;
	const axisOf = (d) => (d % 2 === 0 ? 'x' : 'y');
	const inGrid = (i, j) => i >= 0 && i <= Last && j >= 0 && j <= Last;
	const step = (i, j, d) => ({ i: i + Dirs[d].x, j: j + Dirs[d].y });
	const node = (i, j) => ({ x: lines[i], y: lines[j] });
	const turnOf = (from, to) => (to === from ? 'straight' : to === rightOf(from) ? 'right' : 'left');

	// ---- Şerit parçaları ----
	// Parça: { length, line: {x0,y0,x1,y1} } veya { length, arc: {cx,cy,r,a0,sweep} }
	function linePiece(x0, y0, x1, y1) {
		return { length: Math.hypot(x1 - x0, y1 - y0), line: { x0, y0, x1, y1 } };
	}

	// (i,j) kavşağından d yönündeki komşu kavşağa giden sağ şerit (kavşak alanları hariç).
	function segmentPiece(i, j, d) {
		const a = node(i, j);
		const next = step(i, j, d);
		const b = node(next.i, next.j);
		const f = Dirs[d];
		const r = Dirs[rightOf(d)];
		return linePiece(
			a.x + f.x * Half + r.x * LaneOffset, a.y + f.y * Half + r.y * LaneOffset,
			b.x - f.x * Half + r.x * LaneOffset, b.y - f.y * Half + r.y * LaneOffset);
	}

	// (i,j) kavşağında "from" yönünde girip "to" yönünde çıkan yol.
	function junctionPiece(i, j, from, to) {
		const n = node(i, j);
		const f = Dirs[from];
		const r = Dirs[rightOf(from)];
		const entry = { x: n.x - f.x * Half + r.x * LaneOffset, y: n.y - f.y * Half + r.y * LaneOffset };
		const out = Dirs[to];
		const outRight = Dirs[rightOf(to)];
		const exit = { x: n.x + out.x * Half + outRight.x * LaneOffset, y: n.y + out.y * Half + outRight.y * LaneOffset };
		const turn = turnOf(from, to);
		if (turn === 'straight') return linePiece(entry.x, entry.y, exit.x, exit.y);
		const side = turn === 'right' ? r : Dirs[leftOf(from)];
		const center = { x: n.x - f.x * Half + side.x * Half, y: n.y - f.y * Half + side.y * Half };
		const radius = Math.hypot(entry.x - center.x, entry.y - center.y);
		const a0 = Math.atan2(entry.y - center.y, entry.x - center.x);
		const sweep = turn === 'right' ? Math.PI / 2 : -Math.PI / 2;
		return { length: radius * Math.abs(sweep), arc: { cx: center.x, cy: center.y, r: radius, a0, sweep } };
	}

	// Parça üzerinde s uzaklığındaki nokta ve yön.
	function pointAt(piece, s) {
		const t = L.clamp(s / piece.length, 0, 1);
		if (piece.line) {
			const { x0, y0, x1, y1 } = piece.line;
			return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, yaw: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI };
		}
		const { cx, cy, r, a0, sweep } = piece.arc;
		const a = a0 + sweep * t;
		const yaw = (a * 180) / Math.PI + (sweep > 0 ? 90 : -90);
		return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, yaw: L.wrapDeg(yaw) };
	}

	// Tüm şerit parçaları (kurtarma ve doğurma için).
	const segments = [];
	for (let i = 0; i <= Last; i++) {
		for (let j = 0; j <= Last; j++) {
			for (let d = 0; d < 4; d++) {
				const next = step(i, j, d);
				if (inGrid(next.i, next.j)) segments.push({ i, j, d, piece: segmentPiece(i, j, d) });
			}
		}
	}

	// (x,y) noktasına en yakın şerit; yön farkı da cezalandırılır.
	function nearestLane(x, y, yaw) {
		let best = null;
		for (const segment of segments) {
			const { x0, y0, x1, y1 } = segment.piece.line;
			const length = segment.piece.length;
			const ux = (x1 - x0) / length;
			const uy = (y1 - y0) / length;
			const s = L.clamp((x - x0) * ux + (y - y0) * uy, 0, length);
			const distance = Math.hypot(x - (x0 + ux * s), y - (y0 + uy * s));
			const score = distance + Math.abs(L.wrapDeg(yaw - Dirs[segment.d].yaw)) * 4;
			if (!best || score < best.score) best = { segment, s, distance, score };
		}
		return best;
	}

	// ---- Trafik ışıkları ----
	const Light = { green: 9, yellow: 2.5, allRed: 1.5 };
	Light.half = Light.green + Light.yellow + Light.allRed;
	Light.cycle = Light.half * 2;
	// Dört köşe kavşağında tek yön olduğu için ışık yoktur.
	const hasLight = (i, j) => !((i === 0 || i === Last) && (j === 0 || j === Last));
	const lightClock = (i, j, t) => (((t + ((i + j) % 2) * Light.half) % Light.cycle) + Light.cycle) % Light.cycle;

	function lightState(i, j, axis, t) {
		if (!hasLight(i, j)) return 'green';
		let u = lightClock(i, j, t);
		if (axis === 'y') u = (u + Light.half) % Light.cycle;
		if (u < Light.green) return 'green';
		if (u < Light.green + Light.yellow) return 'yellow';
		return 'red';
	}

	// "axis" yönündeki yeşilin başlamasından bu yana geçen süre (yeşil değilse -1).
	function greenElapsed(i, j, axis, t) {
		if (!hasLight(i, j)) return 0;
		let u = lightClock(i, j, t);
		if (axis === 'y') u = (u + Light.half) % Light.cycle;
		return u < Light.green ? u : -1;
	}

	// ---- Rota ----
	const indexBelow = (v) => {
		for (let k = Last - 1; k >= 0; k--) if (v >= lines[k]) return k;
		return 0;
	};

	// Noktayı yol çizgilerine bağlar: yoldaysa o yol(lar)a, değilse en yakın yola.
	function attach(p) {
		const candidates = [];
		const limit = (v) => L.clamp(v, lines[0], lines[Last]);
		for (let k = 0; k <= Last; k++) {
			const vertical = { x: lines[k], y: limit(p.y) };
			const j = indexBelow(vertical.y);
			candidates.push({ point: vertical, key: `v${k}:${j}`, ends: [{ i: k, j }, { i: k, j: j + 1 }] });
			const horizontal = { x: limit(p.x), y: lines[k] };
			const i = indexBelow(horizontal.x);
			candidates.push({ point: horizontal, key: `h${k}:${i}`, ends: [{ i, j: k }, { i: i + 1, j: k }] });
		}
		for (const c of candidates) c.off = Math.hypot(p.x - c.point.x, p.y - c.point.y);
		const on = candidates.filter((c) => c.off <= Half);
		if (on.length) return on;
		candidates.sort((a, b) => a.off - b.off);
		return candidates.filter((c) => c.off <= candidates[0].off + 1);
	}

	const between = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

	// Yollar üzerinden en kısa rota: { points: [{x,y}...], length }
	function route(from, to) {
		const starts = attach(from);
		const goals = attach(to);
		let best = null;
		for (const s of starts) {
			for (const g of goals) {
				if (s.key !== g.key) continue;
				const total = s.off + between(s.point, g.point) + g.off;
				if (!best || total < best.total) best = { total, path: [s.point, g.point] };
			}
		}
		const dist = new Map();
		const previous = new Map();
		const origin = new Map();
		const open = [];
		const key = (n) => n.i * 16 + n.j;
		const relax = (n, d, via, start) => {
			const k = key(n);
			if (dist.has(k) && dist.get(k) <= d) return;
			dist.set(k, d);
			previous.set(k, via);
			origin.set(k, start || (via && origin.get(key(via))));
			open.push(n);
		};
		for (const s of starts) for (const n of s.ends) relax(n, s.off + between(s.point, node(n.i, n.j)), null, s);
		const done = new Set();
		while (open.length) {
			let at = 0;
			for (let i = 1; i < open.length; i++) if (dist.get(key(open[i])) < dist.get(key(open[at]))) at = i;
			const n = open.splice(at, 1)[0];
			if (done.has(key(n))) continue;
			done.add(key(n));
			for (let d = 0; d < 4; d++) {
				const next = step(n.i, n.j, d);
				if (inGrid(next.i, next.j)) relax(next, dist.get(key(n)) + L.City.pitch, n);
			}
		}
		for (const g of goals) {
			for (const n of g.ends) {
				const total = dist.get(key(n)) + between(node(n.i, n.j), g.point) + g.off;
				if (best && total >= best.total) continue;
				const path = [g.point];
				for (let at = n; at; at = previous.get(key(at))) path.unshift(node(at.i, at.j));
				path.unshift(origin.get(key(n)).point);
				best = { total, path };
			}
		}
		const points = simplify([{ x: from.x, y: from.y }, ...best.path, { x: to.x, y: to.y }]);
		let length = 0;
		for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
		return { points, length };
	}

	// Üst üste binen ve doğru üzerindeki ara noktaları atar.
	function simplify(points) {
		const out = [];
		for (const p of points) {
			const last = out[out.length - 1];
			if (last && Math.hypot(p.x - last.x, p.y - last.y) < 60) continue;
			while (out.length >= 2) {
				const a = out[out.length - 2];
				const b = out[out.length - 1];
				const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
				const forward = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);
				const lengths = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(p.x - b.x, p.y - b.y);
				if (Math.abs(cross) <= lengths * 0.01 && forward >= -lengths * 0.01) out.pop();
				else break;
			}
			out.push({ x: p.x, y: p.y });
		}
		return out;
	}

	// Rotadaki ilk keskin dönüş: { distance, side: 'left'|'right' } veya null.
	function nextTurn(points) {
		let travelled = 0;
		let previous = null;
		for (let i = 1; i < points.length; i++) {
			const dx = points[i].x - points[i - 1].x;
			const dy = points[i].y - points[i - 1].y;
			const length = Math.hypot(dx, dy);
			// Yola bağlanan kısa parçalar dönüş sayılmaz.
			if (length >= 900) {
				const heading = (Math.atan2(dy, dx) * 180) / Math.PI;
				if (previous) {
					const delta = L.wrapDeg(heading - previous.heading);
					if (Math.abs(delta) > 45) return { distance: previous.end, side: delta > 0 ? 'right' : 'left' };
				}
				previous = { heading, end: travelled + length };
			}
			travelled += length;
		}
		return null;
	}

	// Haritada dokunulan noktayı en yakın yola taşır.
	function snapToRoad(x, y) {
		const found = attach({ x, y }).sort((a, b) => a.off - b.off)[0];
		return { x: found.point.x, y: found.point.y };
	}

	// Işıklı kavşakların köşelerindeki direkler (şehir dışına taşanlar konmaz).
	function signalPosts() {
		const out = [];
		const edge = L.City.halfExtent - 20;
		for (let i = 0; i <= Last; i++) {
			for (let j = 0; j <= Last; j++) {
				if (!hasLight(i, j)) continue;
				for (const sx of [-1, 1]) {
					for (const sy of [-1, 1]) {
						const x = lines[i] + sx * (Half + 35);
						const y = lines[j] + sy * (Half + 35);
						if (Math.abs(x) < edge && Math.abs(y) < edge) out.push({ i, j, x, y });
					}
				}
			}
		}
		return out;
	}

	// ---- Özel yerler ----
	const Places = {
		station: { name: 'Karakol', x: 9725, y: -8300, player: { x: 9725, y: -8300, z: 0, yaw: 90 }, car: { x: 9725, y: -7750, z: 0, yaw: 180 } },
		safehouse: { name: 'Güvenli Ev', x: -11100, y: 2050, radius: 600 },
	};
	// Şehir üreticisine dokunmadan eklenen yapılar (Unreal şehriyle eşlik korunur).
	function placePieces() {
		const out = [];
		const add = (paint, x, y, z, sx, sy, sz, solid) => out.push({ paint, x, y, z, sx, sy, sz, yaw: 0, solid });
		add('stationWall', 9725, -9100, 250, 1600, 900, 500, true);
		add('stationBlue', 9725, -9100, 525, 1660, 960, 50, false);
		add('stationBlue', 9725, -8645, 130, 260, 12, 260, false);
		add('beaconBlue', 9725, -8640, 420, 420, 30, 90, false);
		add('garageWall', -11100, 1330, 200, 1660, 60, 400, true);
		add('garageWall', -11900, 2030, 200, 60, 1460, 400, true);
		add('garageWall', -10300, 2030, 200, 60, 1460, 400, true);
		add('beaconGreen', -11100, 1362, 330, 700, 12, 70, false);
		add('beaconGreen', -11100, 1298, 330, 700, 12, 70, false);
		for (const post of signalPosts()) add('signalPost', post.x, post.y, 210, 24, 24, 420, true);
		return out;
	}

	const ViceRoads = {
		lines, Dirs, Half, LaneOffset, Light, rightOf, leftOf, axisOf, inGrid, step, node, turnOf, segments,
		segmentPiece, junctionPiece, pointAt, nearestLane, hasLight, lightState, greenElapsed, attach, route, nextTurn, snapToRoad,
		Places, placePieces, signalPosts,
	};
	if (typeof module !== 'undefined' && module.exports) module.exports = ViceRoads;
	else root.ViceRoads = ViceRoads;
})(typeof self !== 'undefined' ? self : this);
