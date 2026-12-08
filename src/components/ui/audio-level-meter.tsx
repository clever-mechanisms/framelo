import { Meter } from "@heroui/react";

function meterColor(level: number) {
	if (level > 85) return "danger";
	return level > 65 ? "warning" : "accent";
}

export function AudioLevelMeter({ level, className }: { level: number; className?: string }) {
	return (
		<Meter
			aria-label="Microphone level"
			value={Math.min(100, Math.max(0, level))}
			minValue={0}
			maxValue={100}
			size="sm"
			color={meterColor(level)}
			className={className}
		>
			<Meter.Track>
				<Meter.Fill />
			</Meter.Track>
		</Meter>
	);
}
