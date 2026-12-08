import { FilmStrip } from "@/components/ui/icons";
import styles from "../launch/AfterRecordingCardWindow.module.css";

export function AfterRecordingEdgeTab({ label, expand }: { label: string; expand: () => void }) {
	return (
		<button
			type="button"
			className={styles.edgeTab}
			title={label + " (⌥H)"}
			aria-label={label}
			onClick={expand}
		>
			<FilmStrip aria-hidden="true" />
			<span aria-hidden="true" />
		</button>
	);
}
