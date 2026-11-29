(() => {
	'use strict';

	const api = acquireVsCodeApi();
	const canvas = document.querySelector('canvas');
	const context = canvas.getContext('2d');
	const greeting = document.querySelector('h1 span');
	const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
	const TAU = Math.PI * 2;
	const SPIN = TAU / 13;
	const TILT = .18;
	const TREE_HEIGHT = 8.2;
	const phases = [0, .65, 5.2, 6.8, 8.35, 10.6];
	const message = 'С Новым годом!';

	// Индексы каждого сочетания символа и цвета совпадают с ячейками атласа.
	const glyphs = Array.from(' .:,·+*xv%&#@/\\-1CPTAEHKNRS');
	const glyphIndex = new Map(glyphs.map((glyph, index) => [glyph, index]));
	const needles = Array.from('·:+xv%&##1CPTAEHKNRS', glyph => glyphIndex.get(glyph));
	const colors = [];
	const addColors = (...values) => values.map(value => colors.push(value) - 1);
	const pine = addColors('#1d4c33', '#286340', '#347d49', '#449954', '#5ab362', '#7bca76', '#a8de92', '#d1eec1');
	const frost = addColors('#456e74', '#7da4af', '#b3cbd0');
	const snow = addColors('#244253', '#3d657c', '#7a9dac', '#b1cdd6', '#eef5fc');
	const bark = addColors('#583f37', '#866247', '#b68a62');
	const gold = addColors('#987042', '#dab271', '#ffdb90', '#fff1bd');
	const red = addColors('#912644', '#d04d64', '#ff846e', '#ffd4b1');
	const ice = addColors('#324a92', '#5a7dd7', '#9cc8ff', '#d6eeff');
	const teal = addColors('#225b62', '#49858b', '#7cb9b0', '#cde8bd');
	const violet = addColors('#573c6d', '#7e5d98', '#b993cb', '#edc6ee');

	const whorls = [
		[.85, 4.12, 13], [1.55, 3.72, 13], [2.25, 2.78, 12],
		[2.86, 3.28, 12], [3.55, 2.76, 11], [4.18, 1.99, 10],
		[4.7, 2.44, 10], [5.24, 2.01, 9], [5.8, 1.65, 8],
		[6.29, 1.28, 8], [6.8, .95, 7], [7.3, .61, 6], [7.8, .28, 5],
	];

	let seed = 74285;
	function random() {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 0x100000000;
	}

	const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
	const pick = (items) => items[Math.floor(random() * items.length)];
	const eased = value => 1 - (1 - clamp(value)) ** 3;

	function makeBranches() {
		const points = [];
		for (const [height, radius, branches] of whorls) {
			const offset = random() * TAU;
			for (let branch = 0; branch < branches; branch++) {
				const azimuth = offset + TAU * branch / branches;
				const length = radius * (.88 + random() * .17);
				for (let i = 0; i < 215; i++) {
					const along = Math.sqrt(random());
					const angle = azimuth + (random() - .5) * (.95 - along * .75) + .09 * along;
					const distance = length * along;
					const jitter = random() - .5;
					const y = height + .58 * (1 - along) - .26 * along ** 3 + jitter * (.64 - .24 * along);
					const frosted = jitter > .23 && along > .61 && random() < .44;
					points.push({
						x: Math.cos(angle) * distance,
						y,
						z: Math.sin(angle) * distance,
						light: random() * 2.6,
						glyph: pick(needles),
						frosted,
					});
				}
			}
		}
		return points;
	}

	function makeTrunk() {
		return Array.from({ length: 530 }, () => {
			const y = random() * 1.6;
			const angle = random() * TAU;
			const radius = .42 - y * .12;
			return {
				x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius,
				glyph: pick(needles), color: pick(bark),
			};
		});
	}

	function treeRadius(y) {
		const upper = whorls.findIndex(whorl => whorl[0] > y);
		if (upper < 0) {
			return .2;
		}
		const [top, topRadius] = whorls[upper];
		const [bottom, bottomRadius] = whorls[Math.max(0, upper - 1)];
		if (top === bottom) {
			return topRadius;
		}
		return bottomRadius + (topRadius - bottomRadius) * (y - bottom) / (top - bottom);
	}

	function makeGarland() {
		return Array.from({ length: 1540 }, (_, i) => {
			const progress = i / 1539;
			const y = 1 + 6.58 * progress;
			const angle = progress * TAU * 5.8;
			const radius = treeRadius(y) + .16 + .12 * Math.sin(13 * angle);
			return {
				x: radius * Math.cos(angle), y, z: radius * Math.sin(angle), progress,
				glyph: pick(needles), color: gold[i % 8 === 0 ? 2 : 1],
			};
		});
	}

	function makeBaubles() {
		return Array.from({ length: 82 }, (_, i) => {
			const fraction = i / 82;
			const y = 1 + fraction * 5.9;
			const angle = i * 2.39996 + .4 * random();
			const radius = treeRadius(y) + .07 + random() * .29;
			return {
				x: radius * Math.cos(angle), y, z: radius * Math.sin(angle),
				colors: pick([red, red, gold, ice, teal]),
				pulse: random() * TAU, size: .65 + random() * .65,
			};
		});
	}

	function makeGift(x, z, width, height, depth, yaw, paper) {
		const points = [];
		const ribbon = value => Math.abs(value - .5) <= .10;
		const wrapping = Array.from('.::+vxx&&', glyph => glyphIndex.get(glyph));
		for (let row = 0; row <= 13; row++) {
			const v = row / 13;
			for (let col = 0; col <= 16; col++) {
				const u = col / 16;
				const px = width * (u - .5);
				const py = height * u;
				const pz = depth * (v - .5);
				const topRibbon = ribbon(u) || ribbon(v);
				const topColor = topRibbon ? gold[2] : paper[2];
				const frontColor = ribbon(u) ? gold[2] : paper[v > .85 ? 2 : 1];
				const sideColor = ribbon(v) ? gold[1] : paper[u > .85 ? 1 : 0];
				const glyph = pick(wrapping);
				const ribbonGlyph = glyphIndex.get('+');
				points.push({ x: px, y: height, z: pz, color: topColor, glyph: topRibbon ? ribbonGlyph : glyph });
				points.push({ x: px, y: height * v, z: depth / 2, color: frontColor, glyph: ribbon(u) ? ribbonGlyph : glyph });
				points.push({ x: px, y: height * v, z: -depth / 2, color: frontColor, glyph: ribbon(u) ? ribbonGlyph : glyph });
				points.push({ x: width / 2, y: py, z: pz, color: sideColor, glyph: ribbon(v) ? ribbonGlyph : glyph });
				points.push({ x: -width / 2, y: py, z: pz, color: sideColor, glyph: ribbon(v) ? ribbonGlyph : glyph });
			}
		}
		for (const side of [-1, 1]) {
			for (let i = 0; i <= 32; i++) {
				const angle = i * TAU / 32;
				points.push({
					x: side * width * .17 * (1 - Math.cos(angle)),
					y: height + .055 + .25 * Math.abs(Math.sin(angle)),
					z: .19 * Math.sin(angle),
					color: gold[2],
					glyph: glyphIndex.get(i % 3 ? '*' : '+'),
				});
			}
		}
		const cos = Math.cos(yaw);
		const sin = Math.sin(yaw);
		return {
			x, z,
			points: points.map(point => ({
				...point,
				x: point.x * cos - point.z * sin,
				z: point.x * sin + point.z * cos,
			})),
		};
	}

	const branches = makeBranches();
	const trunk = makeTrunk();
	const garland = makeGarland();
	const baubles = makeBaubles();
	const gifts = [
		makeGift(-4.16, 1.85, 1.38, 1.36, 1.23, -.44, ice),
		makeGift(4.08, 1.8, 1.46, 1.34, 1.26, .29, red),
		makeGift(-2.54, 3.12, 1.38, .98, 1.15, .34, teal),
		makeGift(1.7, 3.65, 1.35, 1.38, 1.24, -.37, red),
		makeGift(-.69, 4.43, 1.08, .76, .94, -.32, violet),
		makeGift(3.72, 3.52, .94, .71, .89, .52, ice),
	];
	const ground = Array.from({ length: 2700 }, () => ({
		x: (random() - .5) * 31,
		z: (random() - .4) * 18,
		glyph: glyphIndex.get(pick(['.', '.', '·', ':', '-', 'v'])),
		color: pick([snow[0], snow[0], snow[1]]),
	}));
	const flakes = Array.from({ length: 650 }, () => ({
		x: random(), y: random(), wind: random() * TAU, speed: .016 + random() * .061,
		glyph: glyphIndex.get(pick(['.', '.', '·', '·', '+', '*'])),
		foreground: random() > .84, brightness: random(),
	}));

	let atlas;
	let view;

	function resize() {
		const css = canvas.getBoundingClientRect();
		if (!css.width || !css.height) {
			return;
		}
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const width = Math.round(css.width * dpr);
		const height = Math.round(css.height * dpr);
		if (view?.width === width && view.height === height) {
			return;
		}
		canvas.width = width;
		canvas.height = height;

		const cellHeight = Math.round(clamp(css.height / 75, 6, 12) * dpr);
		const cellWidth = Math.round(cellHeight * .62);
		const cols = Math.floor(width / cellWidth);
		const rows = Math.floor(height / cellHeight);
		const scale = Math.min(width / 12.65, height / 12.45);
		view = {
			width, height, cellHeight, cellWidth, cols, rows, scale,
			offsetX: (width - cols * cellWidth) / 2,
			offsetY: (height - rows * cellHeight) / 2,
			groundY: Math.min(height * .81, (height + scale * 7.65) / 2),
			cells: new Uint16Array(cols * rows),
			depth: new Float32Array(cols * rows),
		};
		atlas = document.createElement('canvas');
		atlas.width = cellWidth * glyphs.length;
		atlas.height = cellHeight * colors.length;
		const brush = atlas.getContext('2d');
		brush.font = `600 ${cellHeight * .93}px "Cascadia Mono", Consolas, "Liberation Mono", monospace`;
		brush.textAlign = 'center';
		brush.textBaseline = 'middle';
		colors.forEach((color, row) => {
			brush.fillStyle = color;
			glyphs.forEach((glyph, col) => brush.fillText(glyph, (col + .5) * cellWidth, (row + .51) * cellHeight));
		});
		context.imageSmoothingEnabled = false;
	}

	function put(col, row, depth, glyph, color) {
		if (col < 0 || col >= view.cols || row < 0 || row >= view.rows) {
			return;
		}
		const cell = row * view.cols + col;
		if (depth >= view.depth[cell]) {
			view.depth[cell] = depth;
			view.cells[cell] = color * glyphs.length + glyph + 1;
		}
	}

	function project(x, y, z) {
		const depth = z + y * TILT;
		const scale = view.scale * 26 / (26 - depth);
		return {
			col: Math.floor((view.width / 2 + x * scale - view.offsetX) / view.cellWidth),
			row: Math.floor((view.groundY - (y - z * TILT) * scale - view.offsetY) / view.cellHeight),
			depth, scale,
		};
	}

	function point(x, y, z, glyph, color) {
		const projected = project(x, y, z);
		put(projected.col, projected.row, projected.depth, glyph, color);
	}

	function drawSnow(time, foreground) {
		for (const flake of flakes) {
			if (flake.foreground !== foreground) {
				continue;
			}
			const wind = Math.sin(time * .46 + flake.wind) * .017;
			const col = Math.floor(((1 + flake.x + wind) % 1) * view.cols);
			const row = Math.floor(((flake.y + time * flake.speed) % 1) * view.rows);
			const bright = flake.brightness + Math.sin(time * 1.5 + flake.wind) * .18;
			const shade = clamp(Math.floor(bright * 4.2) + (foreground ? 1 : 0), 0, snow.length - 1);
			put(col, row, foreground ? 22 : -30, flake.glyph, snow[shade]);
		}
	}

	function drawTree(time, cos, sin) {
		const height = TREE_HEIGHT * clamp((time - phases[1]) / (phases[2] - phases[1]));
		for (const part of trunk) {
			if (part.y > height * 1.4) {
				continue;
			}
			point(part.x * cos - part.z * sin, part.y, part.x * sin + part.z * cos, part.glyph, part.color);
		}
		for (const twig of branches) {
			if (twig.y > height) {
				continue;
			}
			const x = twig.x * cos - twig.z * sin;
			const z = twig.x * sin + twig.z * cos;
			const shade = clamp(Math.floor(3.4 + (z - .5 * x) * .45 + twig.light), 0, pine.length - 1);
			const color = twig.frosted ? frost[shade > 5 ? 2 : 1] : pine[shade];
			point(x, twig.y, z, twig.glyph, color);
		}
		const lit = clamp((time - phases[2]) / 1.75);
		if (lit > 0) {
			for (const lamp of garland) {
				if (lamp.progress > lit) {
					break;
				}
				point(lamp.x * cos - lamp.z * sin, lamp.y, lamp.x * sin + lamp.z * cos, lamp.glyph, lamp.color);
			}
		}
	}

	let halos = [];

	function drawBaubles(time, cos, sin) {
		const progress = clamp((time - phases[2] - .35) / 1.8);
		if (!progress) {
			return;
		}
		for (const lamp of baubles) {
			if (lamp.y > 1 + 6.4 * progress) {
				break;
			}
			const x = lamp.x * cos - lamp.z * sin;
			const z = lamp.x * sin + lamp.z * cos;
			const projection = project(x, lamp.y, z);
			const pulse = .5 + .5 * Math.sin(time * 2 + lamp.pulse);
			const bright = lamp.colors[pulse > .68 ? 3 : 2];
			put(projection.col, projection.row, projection.depth, glyphIndex.get(pulse > .68 ? '*' : '+'), bright);
			if (lamp.size > .92) {
				put(projection.col, projection.row + 1, projection.depth - .04, glyphIndex.get('x'), lamp.colors[1]);
				put(projection.col - 1, projection.row, projection.depth - .04, glyphIndex.get('·'), lamp.colors[2]);
				put(projection.col + 1, projection.row, projection.depth - .04, glyphIndex.get('·'), lamp.colors[2]);
				halos.push({ ...projection, color: bright, radius: (2.2 + pulse) * view.cellWidth, strength: .44 + pulse * .38 });
			}
		}
	}

	const starGlyphs = [
		'    *    ',
		'    #    ',
		'   &#&   ',
		'··*###*··',
		'  *###*  ',
		'   &#&   ',
		'  *   *  ',
	];

	function drawStar(time) {
		const growth = eased((time - phases[3]) / .76);
		if (!growth) {
			return;
		}
		const { col, row, depth } = project(0, TREE_HEIGHT + .25, 0);
		const sparkle = .52 + .48 * Math.sin(time * 2.4);
		for (let y = 0; y < starGlyphs.length; y++) {
			for (let x = 0; x < starGlyphs[y].length; x++) {
				const glyph = starGlyphs[y][x];
				const distance = Math.hypot((x - 4) * .86, y - 3);
				if (glyph === ' ' || distance > growth * 3.8) {
					continue;
				}
				put(col + x - 4, row + y - 3, depth + .2, glyphIndex.get(glyph), gold[glyph === '·' ? 1 : 3]);
			}
		}
		if (growth > .9) {
			for (let ray = 0; ray < 8; ray++) {
				const angle = TAU * ray / 8;
				const length = 5.5 + 2.5 * (1 + Math.sin(time * 2 + ray * 1.7)) / 2;
				put(col + Math.round(Math.cos(angle) * length), row + Math.round(Math.sin(angle) * length * .55),
					depth + .2, glyphIndex.get(ray % 2 ? '·' : '+'), gold[1]);
			}
		}
		halos.push({ col, row, depth: depth + .2, color: gold[2], radius: (5.5 + sparkle * 2) * view.cellWidth, strength: .6 });
	}

	function drawGifts(time) {
		for (const [index, gift] of gifts.entries()) {
			const progress = clamp((time - phases[4] - index * .26) / .88);
			if (!progress) {
				continue;
			}
			const size = eased(progress) + Math.sin(progress * Math.PI) * .09;
			for (const face of gift.points) {
				point(gift.x + face.x * size, face.y * size, gift.z + face.z * size, face.glyph, face.color);
			}
		}
	}

	function paint() {
		const { width, height, cellWidth, cellHeight, cols, rows, offsetX, offsetY, cells, depth } = view;
		context.clearRect(0, 0, width, height);
		for (const light of halos) {
			if (light.col < 0 || light.col >= cols || light.row < 0 || light.row >= rows
				|| depth[light.row * cols + light.col] > light.depth + .02) {
				continue;
			}
			const x = offsetX + (light.col + .5) * cellWidth;
			const y = offsetY + (light.row + .5) * cellHeight;
			const glow = context.createRadialGradient(x, y, 0, x, y, light.radius);
			glow.addColorStop(0, colors[light.color] + '70');
			glow.addColorStop(1, colors[light.color] + '00');
			context.globalAlpha = light.strength;
			context.fillStyle = glow;
			context.fillRect(x - light.radius, y - light.radius, light.radius * 2, light.radius * 2);
		}
		context.globalAlpha = 1;
		for (let row = 0; row < rows; row++) {
			for (let col = 0; col < cols; col++) {
				const entry = cells[row * cols + col];
				if (!entry) {
					continue;
				}
				const glyph = (entry - 1) % glyphs.length;
				const color = Math.floor((entry - 1) / glyphs.length);
				context.drawImage(atlas, glyph * cellWidth, color * cellHeight, cellWidth, cellHeight,
					Math.round(offsetX + col * cellWidth), Math.round(offsetY + row * cellHeight), cellWidth, cellHeight);
			}
		}
	}

	let phase = -1;
	let lastReport = -1;

	function render(time, staticScene) {
		const yaw = time * SPIN;
		const cos = Math.cos(yaw);
		const sin = Math.sin(yaw);
		view.cells.fill(0);
		view.depth.fill(-Infinity);
		halos = [];
		drawSnow(time, false);
		for (const snowflake of ground) {
			point(snowflake.x, -.06, snowflake.z, snowflake.glyph, snowflake.color);
		}
		drawTree(time, cos, sin);
		drawBaubles(time, cos, sin);
		drawStar(time);
		drawGifts(time);
		drawSnow(time, true);
		paint();

		const count = clamp(Math.floor((time - phases.at(-1)) * 13), 0, message.length);
		if (greeting.textContent.length !== count) {
			greeting.textContent = message.slice(0, count);
		}
		while (phase + 1 < phases.length && time >= phases[phase + 1]) {
			phase++;
			api.postMessage({ type: 'phase', phase });
		}
		const second = Math.floor(time);
		if (!staticScene && phase === phases.length - 1 && lastReport !== second) {
			lastReport = second;
			api.postMessage({ type: 'rotation', degrees: Math.floor(yaw * 360 / TAU) % 360 });
		}
	}

	const startTime = api.getState()?.startTime ?? Date.now();
	api.setState({ startTime });
	const openedAt = performance.now();
	const previousElapsed = Math.max(0, (Date.now() - startTime) / 1000);
	const reduced = () => reduceMotion.matches || document.body.classList.contains('vscode-reduce-motion');
	let frame = 0;
	let lastFrame = -Infinity;

	function animate(now) {
		if (view && now - lastFrame >= 32) {
			render(previousElapsed + Math.max(0, now - openedAt) / 1000, false);
			lastFrame = now;
		}
		frame = requestAnimationFrame(animate);
	}

	function update() {
		resize();
		cancelAnimationFrame(frame);
		if (!view) {
			return;
		}
		if (reduced()) {
			render(12.7, true);
		} else {
			frame = requestAnimationFrame(animate);
		}
	}

	new ResizeObserver(update).observe(canvas);
	reduceMotion.addEventListener('change', update);
	new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ['class'] });
	update();
})();
