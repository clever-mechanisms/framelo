import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { UploadSimple as Upload } from "@/components/ui/icons";
import { toast } from "@/components/ui/toast";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { useScopedT } from "../../../contexts/I18nContext";
import { HINT_CLASS, InspectorGroup } from "../controls/primitives";

const VALID_IMAGE_TYPES = new Set([
	"image/jpeg",
	"image/jpg",
	"image/png",
	"image/gif",
	"image/webp",
]);

/** Upload and preview of an image annotation's picture (stored as a data URL). */
export function ImageAnnotationSettings({
	annotation,
	onContentChange,
}: {
	annotation: AnnotationRegion;
	onContentChange: (content: string) => void;
}) {
	const t = useScopedT("editor");
	const fileInputRef = useRef<HTMLInputElement>(null);

	const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
		const files = event.target.files;
		if (!files || files.length === 0) return;

		const file = files[0];

		// Validate file type
		if (!VALID_IMAGE_TYPES.has(file.type)) {
			toast.error(t("annotations.imageUploadError"), {
				description: t("annotations.imageUploadErrorDescription"),
			});
			event.target.value = "";
			return;
		}

		const reader = new FileReader();

		reader.onload = (e) => {
			const dataUrl = e.target?.result as string;
			if (dataUrl) {
				onContentChange(dataUrl);
				toast.success(t("annotations.imageUploadSuccess"));
			}
		};

		reader.onerror = () => {
			toast.error(t("annotations.imageUploadFailed"), {
				description: t("annotations.imageUploadFailedDescription"),
			});
		};

		reader.readAsDataURL(file);
		event.target.value = "";
	};

	return (
		<InspectorGroup>
			<input
				type="file"
				ref={fileInputRef}
				onChange={handleImageUpload}
				accept=".jpg,.jpeg,.png,.gif,.webp,image/*"
				className="hidden"
			/>
			{annotation.content?.startsWith("data:image") ? (
				<div className="overflow-hidden rounded-lg bg-surface-secondary p-2">
					<img
						src={annotation.content}
						alt="Uploaded annotation"
						className="h-auto w-full rounded-sm"
					/>
				</div>
			) : null}
			<div className="flex flex-col gap-2">
				<Button
					onClick={() => fileInputRef.current?.click()}
					variant="secondary"
					size="sm"
					className="w-full"
				>
					<Upload className="size-4" />
					{t("annotations.uploadImage")}
				</Button>
				<p className={HINT_CLASS}>{t("annotations.supportedFormats")}</p>
			</div>
		</InspectorGroup>
	);
}
