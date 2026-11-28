// Mini harita ve büyük harita çizimi (2B tuval). Oyun birimi cm; haritada kuzey (K) -y yönüdür.
(function (root) {
	'use strict';
	const isNode = typeof module !== 'undefined' && module.exports;
	const L = isNode ? require('./logic.js') : root.ViceLogic;
	const R = isNode ? require('./roads.js') : root.ViceRoads;
	const City = L.City;

	const Edge = City.halfExtent + 200; // haritanın dünya yarı genişliği
	const Range = { foot: 5500, car: 8500 }; // mini haritanın yarıçapı
	const Colors = {
		water: '#0b1c2c', ground: '#17121d', road: '#7d7791', block: '#2d2438', park: '#1d5530', plaza: '#6b2a50', port: '#54302c',
		station: '#2f6bff', safe: '#27d877', start: '#ffc223', goal: '#19d3f3', waypoint: '#ff2d92', route: '#ff2d92', mission: '#19d3f3',
		car: '#ffffff', player: '#ffffff', text: '#ffffff',
	};

	const blockColor = (ix, iy) => (ix === 1 && iy === 4 ? Colors.park : ix === 2 && iy === 2 ? Colors.plaza : ix === 5 && iy === 5 ? Colors.port : Colors.block);

	// Şehrin zemini, verilen tuvale dünya koordinatlarıyla çizilir.
	function paintCity(ctx) {
		ctx.fillStyle = Colors.road;
		ctx.fillRect(-City.halfExtent, -City.halfExtent, City.halfExtent * 2, City.halfExtent * 2);
		for (let ix = 0; ix < City.blocks; ix++) {
			for (let iy = 0; iy < City.blocks; iy++) {
				const b = City.blockBounds(ix, iy);
				ctx.fillStyle = blockColor(ix, iy);
				ctx.fillRect(b.minX, b.minY, City.blockSize, City.blockSize);
			}
		}
		// Karakol ve güvenli ev yapıları
		ctx.fillStyle = Colors.station;
		ctx.fillRect(8925, -9550, 1600, 900);
		ctx.fillStyle = Colors.safe;
		ctx.fillRect(-11930, 1300, 1660, 1460);
	}

	let cache = null;
	function cityImage(size = 1024) {
		if (cache) return cache;
		const canvas = root.document.createElement('canvas');
		canvas.width = canvas.height = size;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = Colors.water;
		ctx.fillRect(0, 0, size, size);
		ctx.setTransform(size / (Edge * 2), 0, 0, size / (Edge * 2), size / 2, size / 2);
		paintCity(ctx);
		cache = canvas;
		return canvas;
	}

	function routeLine(ctx, points, width) {
		if (!points || points.length < 2) return;
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		for (const [color, extra] of [['rgba(0,0,0,.55)', 1.7], [Colors.route, 1]]) {
			ctx.strokeStyle = color;
			ctx.lineWidth = width * extra;
			ctx.beginPath();
			points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
			ctx.stroke();
		}
	}

	// Harita simgesi (ekran koordinatında). label: simgenin içindeki harf.
	function badge(ctx, x, y, radius, color, label, shape = 'circle') {
		ctx.beginPath();
		if (shape === 'square') ctx.rect(x - radius * 0.9, y - radius * 0.9, radius * 1.8, radius * 1.8);
		else if (shape === 'diamond') {
			ctx.moveTo(x, y - radius * 1.25);
			ctx.lineTo(x + radius * 1.1, y);
			ctx.lineTo(x, y + radius * 1.25);
			ctx.lineTo(x - radius * 1.1, y);
			ctx.closePath();
		} else ctx.arc(x, y, radius, 0, Math.PI * 2);
		ctx.fillStyle = color;
		ctx.fill();
		ctx.lineWidth = Math.max(radius * 0.22, 1);
		ctx.strokeStyle = '#100a1c';
		ctx.stroke();
		if (label) {
			ctx.fillStyle = '#100a1c';
			ctx.font = `800 ${Math.round(radius * 1.3)}px system-ui, Roboto, sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(label, x, y + radius * 0.08);
		}
	}

	function arrow(ctx, x, y, radius, angle, color) {
		ctx.save();
		ctx.translate(x, y);
		ctx.rotate(angle);
		ctx.beginPath();
		ctx.moveTo(radius * 1.25, 0);
		ctx.lineTo(-radius * 0.85, radius * 0.85);
		ctx.lineTo(-radius * 0.4, 0);
		ctx.lineTo(-radius * 0.85, -radius * 0.85);
		ctx.closePath();
		ctx.fillStyle = color;
		ctx.fill();
		ctx.lineWidth = Math.max(radius * 0.18, 1);
		ctx.strokeStyle = '#100a1c';
		ctx.stroke();
		ctx.restore();
	}

	// state: session.mapState()
	function symbols(state) {
		const out = [
			{ x: R.Places.station.x, y: -9100, color: Colors.station, label: 'P', shape: 'square', name: 'Karakol', pinned: false },
			{ x: R.Places.safehouse.x, y: R.Places.safehouse.y, color: Colors.safe, label: 'E', shape: 'square', name: 'Güvenli Ev', pinned: state.level > 0 },
		];
		for (const m of state.markers) {
			if (m.kind === 'start') out.push({ x: m.x, y: m.y, color: Colors.start, label: 'G', name: 'Görev', pinned: true });
			else if (m.kind === 'goal' || m.kind === 'vehicle') out.push({ x: m.x, y: m.y, color: Colors.goal, label: '!', name: 'Hedef', pinned: true });
			else if (m.kind === 'waypoint') out.push({ x: m.x, y: m.y, color: Colors.waypoint, label: '', shape: 'diamond', name: 'GPS', pinned: true });
		}
		return out;
	}

	const policeColor = (state, unit) => (unit.mode === 'leave' ? '#8c95b8' : Math.floor(state.time * 4 + unit.id) % 2 ? '#ff2b2b' : '#2b6bff');

	// Mini harita: oyuncu ortada, bakış yönü yukarıda.
	function drawMini(ctx, size, state) {
		const half = size / 2;
		const range = state.inCar ? Range.car : Range.foot;
		const k = half / range;
		const turn = L.toRad(-90 - state.viewYaw);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, size, size);
		ctx.save();
		ctx.beginPath();
		ctx.arc(half, half, half, 0, Math.PI * 2);
		ctx.clip();
		ctx.fillStyle = Colors.water;
		ctx.fillRect(0, 0, size, size);
		ctx.translate(half, half);
		ctx.rotate(turn);
		ctx.scale(k, k);
		ctx.translate(-state.here.x, -state.here.y);
		ctx.drawImage(cityImage(), -Edge, -Edge, Edge * 2, Edge * 2);
		routeLine(ctx, state.route, 260);
		ctx.restore();

		// Dünya noktasının mini haritadaki yeri; rim: dışarıdaysa kenara tutturulur.
		const place = (p, rim) => {
			const dx = (p.x - state.here.x) * k;
			const dy = (p.y - state.here.y) * k;
			let x = dx * Math.cos(turn) - dy * Math.sin(turn);
			let y = dx * Math.sin(turn) + dy * Math.cos(turn);
			const length = Math.hypot(x, y);
			const limit = half * 0.86;
			if (length > limit) {
				if (!rim) return null;
				x *= limit / length;
				y *= limit / length;
			}
			return { x: half + x, y: half + y };
		};
		const dot = Math.max(size * 0.045, 3);
		for (const s of symbols(state)) {
			const p = place(s, s.pinned);
			if (p) badge(ctx, p.x, p.y, dot * 1.25, s.color, s.label, s.shape);
		}
		if (!state.inCar && state.car) {
			const p = place(state.car, false);
			if (p) badge(ctx, p.x, p.y, dot * 0.8, Colors.car, '', 'square');
		}
		for (const unit of state.police) {
			const p = place(unit, state.level > 0);
			if (p) badge(ctx, p.x, p.y, dot, policeColor(state, unit), '');
		}
		arrow(ctx, half, half, dot * 1.45, L.toRad(state.heading) + turn, Colors.player);
		// Kuzey işareti
		const north = { x: Math.cos(turn - Math.PI / 2), y: Math.sin(turn - Math.PI / 2) };
		badge(ctx, half + north.x * half * 0.84, half + north.y * half * 0.84, dot * 1.05, 'rgba(255,255,255,.85)', 'K');
	}

	// Büyük haritanın ekrandaki yerleşimi: şehir karesi ortada, kuzey yukarıda.
	function fullView(width, height) {
		const size = Math.min(height * 0.94, width * 0.62); // yanlarda yazı ve düğmelere yer kalır
		return { left: (width - size) / 2, top: (height - size) / 2, size, k: size / (Edge * 2) };
	}
	const toScreen = (view, x, y) => ({ x: view.left + (x + Edge) * view.k, y: view.top + (y + Edge) * view.k });
	const toWorld = (view, px, py) => ({ x: (px - view.left) / view.k - Edge, y: (py - view.top) / view.k - Edge });
	const inCity = (p) => Math.abs(p.x) <= City.halfExtent && Math.abs(p.y) <= City.halfExtent;

	function drawFull(ctx, width, height, state) {
		const view = fullView(width, height);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, width, height);
		ctx.fillStyle = 'rgba(8, 4, 20, .93)';
		ctx.fillRect(0, 0, width, height);
		ctx.drawImage(cityImage(), view.left, view.top, view.size, view.size);
		ctx.save();
		ctx.setTransform(view.k, 0, 0, view.k, view.left + Edge * view.k, view.top + Edge * view.k);
		routeLine(ctx, state.route, 330);
		ctx.restore();
		const dot = Math.max(view.size * 0.016, 4);
		const label = (text, x, y) => {
			ctx.font = `700 ${Math.round(dot * 1.5)}px system-ui, Roboto, sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'top';
			ctx.lineWidth = dot * 0.45;
			ctx.strokeStyle = '#100a1c';
			ctx.strokeText(text, x, y);
			ctx.fillStyle = Colors.text;
			ctx.fillText(text, x, y);
		};
		for (const s of symbols(state)) {
			const p = toScreen(view, s.x, s.y);
			badge(ctx, p.x, p.y, dot * 1.15, s.color, s.label, s.shape);
			label(s.name, p.x, p.y + dot * 1.45);
		}
		if (!state.inCar && state.car) {
			const p = toScreen(view, state.car.x, state.car.y);
			badge(ctx, p.x, p.y, dot * 0.75, Colors.car, '', 'square');
			label('Araban', p.x, p.y + dot);
		}
		for (const unit of state.police) {
			const p = toScreen(view, unit.x, unit.y);
			badge(ctx, p.x, p.y, dot * 0.75, policeColor(state, unit), '');
		}
		const me = toScreen(view, state.here.x, state.here.y);
		arrow(ctx, me.x, me.y, dot * 1.35, L.toRad(state.heading), Colors.player);
		badge(ctx, view.left + view.size - dot * 2.2, view.top + dot * 2.2, dot * 1.3, 'rgba(255,255,255,.9)', 'K');
		return view;
	}

	const ViceMap = { drawMini, drawFull, fullView, toScreen, toWorld, inCity, symbols, Range, Edge };
	if (isNode) module.exports = ViceMap;
	else root.ViceMap = ViceMap;
})(typeof self !== 'undefined' ? self : this);
