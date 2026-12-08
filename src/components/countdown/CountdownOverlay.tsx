import { Card } from "@heroui/react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

import { useI18n } from "@/contexts/I18nContext";

export function CountdownOverlay() {
	const { t } = useI18n();
	const [countdown, setCountdown] = useState<number | null>(null);

	useEffect(() => {
		void window.electronAPI.getActiveCountdown().then((result) => {
			if (result.success && typeof result.seconds === "number") {
				setCountdown(result.seconds);
			}
		});

		const cleanup = window.electronAPI.onCountdownTick((seconds: number) => {
			setCountdown(seconds);
		});

		return cleanup;
	}, []);

	const handleCancel = useCallback(() => {
		window.electronAPI.cancelCountdown();
	}, []);

	const handleKeyDown = useCallback(
		(event: KeyboardEvent) => {
			if (event.key === "Escape") {
				handleCancel();
			}
		},
		[handleCancel],
	);

	useEffect(() => {
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [handleKeyDown]);

	if (countdown === null) {
		return null;
	}

	return (
		// A click screen: a click anywhere cancels, as Escape does from the keyboard (above).
		<div
			role="presentation"
			className="fixed inset-0 flex items-center justify-center"
			onClick={handleCancel}
		>
			<Card
				className="size-44 items-center justify-center gap-2 shadow-float"
				aria-live="assertive"
			>
				{/* Each tick settles in from slightly larger; MotionConfig drops the scale
				    under reduced motion and keeps a plain fade. */}
				<div className="grid h-18 place-items-center">
					<AnimatePresence initial={false} mode="popLayout">
						<motion.span
							key={countdown}
							className="col-start-1 row-start-1 text-7xl font-semibold tracking-tight tabular-nums"
							initial={{ opacity: 0, scale: 1.15 }}
							animate={{ opacity: 1, scale: 1 }}
							exit={{ opacity: 0, scale: 0.9 }}
							transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
						>
							{countdown}
						</motion.span>
					</AnimatePresence>
				</div>
				<Button
					variant="secondary"
					size="sm"
					onClick={(event) => {
						event.stopPropagation();
						handleCancel();
					}}
				>
					{t("common.actions.cancel", "Cancel")}
				</Button>
			</Card>
		</div>
	);
}
