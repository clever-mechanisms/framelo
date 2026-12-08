import { Slider as HeroSlider } from "@heroui/react";
import { type ComponentProps, forwardRef } from "react";

type SliderProps = Omit<
	Omit<ComponentProps<typeof HeroSlider>, "children"> & { children?: import("react").ReactNode },
	"onChange" | "onChangeEnd" | "value" | "defaultValue"
> & {
	value?: number[];
	defaultValue?: number[];
	min?: number;
	max?: number;
	disabled?: boolean;
	onValueChange?: (value: number[]) => void;
	onValueCommit?: (value: number[]) => void;
};
/** One thumb per value: a thumb is identified by its number, 0 to count - 1. */
function thumbIndexes(count: number): number[] {
	return Array.from({ length: count }, (_, thumb) => thumb);
}
export const Slider = forwardRef<HTMLDivElement, SliderProps>(function Slider(
	{ min, max, disabled, onValueChange, onValueCommit, children, ...props },
	ref,
) {
	return (
		<HeroSlider
			{...props}
			ref={ref}
			minValue={min}
			maxValue={max}
			isDisabled={disabled}
			onChange={(value) => onValueChange?.(Array.isArray(value) ? value : [value])}
			onChangeEnd={(value) => onValueCommit?.(Array.isArray(value) ? value : [value])}
		>
			{children}
			<HeroSlider.Track>
				<HeroSlider.Fill />
				{thumbIndexes((props.value ?? props.defaultValue ?? [0]).length).map((thumb) => (
					<HeroSlider.Thumb key={thumb} index={thumb} />
				))}
			</HeroSlider.Track>
		</HeroSlider>
	);
});
