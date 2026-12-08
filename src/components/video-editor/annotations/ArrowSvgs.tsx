import type { ArrowDirection } from "@/lib/scene/model/annotations";

interface ArrowSvgProps {
	color: string;
	strokeWidth: number;
	className?: string;
}

/**
 * Inline SVG arrow components for 8 directions.
 * These match the visual style of the previous icon-based arrows but use
 * pure SVG paths for easy replication in export.
 */
function createArrow(path: string) {
	return function Arrow({ color, strokeWidth, className }: ArrowSvgProps) {
		return (
			<svg
				viewBox="0 0 100 100"
				className={className}
				style={{ width: "100%", height: "100%" }}
			>
				<defs>
					<filter id="arrow-shadow">
						<feDropShadow dx="0" dy="2" stdDeviation="4" floodOpacity="0.3" />
					</filter>
				</defs>
				<path
					d={path}
					stroke={color}
					strokeWidth={strokeWidth}
					strokeLinecap="round"
					strokeLinejoin="round"
					fill="none"
					filter="url(#arrow-shadow)"
				/>
			</svg>
		);
	};
}

const ARROW_COMPONENTS: Record<ArrowDirection, ReturnType<typeof createArrow>> = {
	up: createArrow("M 50 20 L 50 80 M 50 20 L 35 35 M 50 20 L 65 35"),
	down: createArrow("M 50 20 L 50 80 M 50 80 L 35 65 M 50 80 L 65 65"),
	left: createArrow("M 80 50 L 20 50 M 20 50 L 35 35 M 20 50 L 35 65"),
	right: createArrow("M 20 50 L 80 50 M 80 50 L 65 35 M 80 50 L 65 65"),
	"up-right": createArrow("M 25 75 L 75 25 M 75 25 L 60 30 M 75 25 L 70 40"),
	"up-left": createArrow("M 75 75 L 25 25 M 25 25 L 40 30 M 25 25 L 30 40"),
	"down-right": createArrow("M 25 25 L 75 75 M 75 75 L 70 60 M 75 75 L 60 70"),
	"down-left": createArrow("M 75 25 L 25 75 M 25 75 L 30 60 M 25 75 L 40 70"),
};

export function getArrowComponent(direction: ArrowDirection) {
	return ARROW_COMPONENTS[direction];
}
