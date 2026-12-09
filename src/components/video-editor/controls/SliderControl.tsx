import { Label, Slider } from "@heroui/react";
import { memo } from "react";

interface SliderControlProps {
	label: string;
	ariaLabel?: string;
	value: number;
	min: number;
	max: number;
	step: number;
	onChange: (value: number) => void;
	onChangeEnd?: (value: number) => void;
	formatValue: (value: number) => string;
}
export const SliderControl = memo(function SliderControl({
	label,
	ariaLabel,
	value,
	min,
	max,
	step,
	onChange,
	onChangeEnd,
	formatValue,
}: SliderControlProps) {
	return (
		<Slider
			aria-label={ariaLabel ?? label}
			value={value}
			minValue={min}
			maxValue={max}
			step={step}
			onChange={(value) => onChange(Number(value))}
			onChangeEnd={onChangeEnd ? (value) => onChangeEnd(Number(value)) : undefined}
			className="w-full"
		>
			{/* Label 12/500, value 12 tabular muted; track and thumb come from index.css. */}
			<Label className="text-xs font-medium">{label}</Label>
			<Slider.Output className="text-xs font-normal tabular-nums text-muted">
				{() => formatValue(value)}
			</Slider.Output>
			<Slider.Track>
				<Slider.Fill />
				<Slider.Thumb />
			</Slider.Track>
		</Slider>
	);
});
