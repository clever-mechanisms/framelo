// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/spring_mass_damper.rs
//
// Analytic 2D spring-mass-damper used by the zoom camera timeline. Every `run`
// solves the closed-form motion for one step against the current target, so a
// target can change between steps while position and velocity carry over.
// Framelo runs it in float64 (Cap uses f32); results are deterministic either way.

export interface SpringMassDamperConfig {
	/** Spring constant k (Cap calls it tension). */
	tension: number;
	mass: number;
	/** Damping coefficient c (Cap calls it friction). */
	friction: number;
}

export interface Vec2 {
	x: number;
	y: number;
}

const REST_VELOCITY_THRESHOLD = 0.0001;
const REST_DISPLACEMENT_THRESHOLD = 0.00001;
const CRITICAL_EPSILON = 0.01;

type SpringStep =
	| {
			kind: "underdamped";
			omega0: number;
			zeta: number;
			omegaD: number;
			bDivisor: number;
			decay: number;
			cosTerm: number;
			sinTerm: number;
	  }
	| { kind: "overdamped"; s1: number; s2: number; denom: number; e1: number; e2: number }
	| { kind: "overdamped-degenerate"; t: number; sAvg: number; decay: number }
	| { kind: "critical"; t: number; omega0: number; decay: number };

function createSpringStep(t: number, omega0: number, zeta: number): SpringStep {
	if (zeta < 1 - CRITICAL_EPSILON) {
		const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
		return {
			kind: "underdamped",
			omega0,
			zeta,
			omegaD,
			bDivisor: Math.max(omegaD, 1e-4),
			decay: Math.exp(-zeta * omega0 * t),
			cosTerm: Math.cos(omegaD * t),
			sinTerm: Math.sin(omegaD * t),
		};
	}
	if (zeta > 1 + CRITICAL_EPSILON) {
		const sqrtTerm = Math.sqrt(zeta * zeta - 1);
		const s1 = -omega0 * (zeta - sqrtTerm);
		const s2 = -omega0 * (zeta + sqrtTerm);
		const denom = s1 - s2;
		if (Math.abs(denom) < 1e-10) {
			const sAvg = 0.5 * (s1 + s2);
			return { kind: "overdamped-degenerate", t, sAvg, decay: Math.exp(sAvg * t) };
		}
		return { kind: "overdamped", s1, s2, denom, e1: Math.exp(s1 * t), e2: Math.exp(s2 * t) };
	}
	return { kind: "critical", t, omega0, decay: Math.exp(-omega0 * t) };
}

/** One axis: displacement from target and velocity after the step. */
function solveSpringStep(step: SpringStep, displacement: number, velocity: number) {
	switch (step.kind) {
		case "underdamped": {
			const { omega0, zeta, omegaD, bDivisor, decay, cosTerm, sinTerm } = step;
			const a = displacement;
			const b = (velocity + displacement * zeta * omega0) / bDivisor;
			return {
				displacement: decay * (a * cosTerm + b * sinTerm),
				velocity:
					decay *
					((b * omegaD - a * zeta * omega0) * cosTerm -
						(a * omegaD + b * zeta * omega0) * sinTerm),
			};
		}
		case "overdamped": {
			const { s1, s2, denom, e1, e2 } = step;
			const c1 = (velocity - displacement * s2) / denom;
			const c2 = displacement - c1;
			return {
				displacement: c1 * e1 + c2 * e2,
				velocity: c1 * s1 * e1 + c2 * s2 * e2,
			};
		}
		case "overdamped-degenerate": {
			const { t, sAvg, decay } = step;
			const slope = velocity - displacement * sAvg;
			return {
				displacement: decay * (displacement + slope * t),
				velocity: decay * (slope + sAvg * (displacement + slope * t)),
			};
		}
		case "critical": {
			const { t, omega0, decay } = step;
			const b = velocity + displacement * omega0;
			return {
				displacement: decay * (displacement + b * t),
				velocity: decay * (b - omega0 * (displacement + b * t)),
			};
		}
	}
}

export class SpringMassDamper {
	position: Vec2 = { x: 0, y: 0 };
	velocity: Vec2 = { x: 0, y: 0 };
	target: Vec2 = { x: 0, y: 0 };
	private config: SpringMassDamperConfig;
	private cachedStep: {
		dtMs: number;
		tension: number;
		mass: number;
		friction: number;
		step: SpringStep;
	} | null = null;

	constructor(config: SpringMassDamperConfig) {
		this.config = { ...config };
	}

	setConfig(config: SpringMassDamperConfig) {
		this.config = { ...config };
	}

	private step(dtMs: number): SpringStep {
		const { tension, mass, friction } = this.config;
		const cached = this.cachedStep;
		if (
			cached?.dtMs === dtMs &&
			cached.tension === tension &&
			cached.mass === mass &&
			cached.friction === friction
		) {
			return cached.step;
		}
		const safeMass = Math.max(mass, 0.001);
		const omega0 = Math.sqrt(tension / safeMass);
		const zeta = friction / (2 * Math.sqrt(tension * safeMass));
		const step = createSpringStep(dtMs / 1000, omega0, zeta);
		this.cachedStep = { dtMs, tension, mass, friction, step };
		return step;
	}

	/** Advances `dtMs` toward the current target and returns the new position. */
	run(dtMs: number): Vec2 {
		if (Number.isNaN(dtMs) || dtMs <= 0) return this.position;
		const step = this.step(dtMs);
		const x = solveSpringStep(step, this.position.x - this.target.x, this.velocity.x);
		const y = solveSpringStep(step, this.position.y - this.target.y, this.velocity.y);
		this.position = { x: this.target.x + x.displacement, y: this.target.y + y.displacement };
		this.velocity = { x: x.velocity, y: y.velocity };

		const displacement = Math.hypot(x.displacement, y.displacement);
		const speed = Math.hypot(x.velocity, y.velocity);
		if (displacement < REST_DISPLACEMENT_THRESHOLD && speed < REST_VELOCITY_THRESHOLD) {
			this.position = { ...this.target };
			this.velocity = { x: 0, y: 0 };
		}
		return this.position;
	}

	isAtRest(): boolean {
		return (
			this.position.x === this.target.x &&
			this.position.y === this.target.y &&
			this.velocity.x === 0 &&
			this.velocity.y === 0
		);
	}
}
