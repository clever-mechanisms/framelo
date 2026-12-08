import { Card } from "@heroui/react";
import { type ComponentType, lazy, Suspense, useEffect, useState } from "react";
import { HomeLoadingSkeleton } from "./components/video-editor/dashboard/HomeLoadingSkeleton";
import { EditorLoadingSkeleton } from "./components/video-editor/layout/EditorLoadingSkeleton";
import { useI18n } from "./contexts/I18nContext";
import { getStartupView } from "./lib/startupView";

type WindowModule = { default: ComponentType };

// Each window's module is loaded before the first render (see preloadWindowComponent).
// A lazy component that suspends on mount is revealed only after React's ~300ms
// Suspense fallback throttle. Overlays have no loading fallback, and the editor's
// static boot shell in index.html stays painted until the first commit replaces it.
const windowLoaders: Record<string, () => Promise<WindowModule>> = {
	"hud-overlay": () => import("./components/launch/HudWindow"),
	"source-selector": () =>
		import("./components/launch/SourceSelector").then((module) => ({
			default: module.SourceSelector,
		})),
	countdown: () =>
		import("./components/countdown/CountdownOverlay").then((module) => ({
			default: module.CountdownOverlay,
		})),
	"update-toast": () =>
		import("./components/launch/UpdateToastWindow").then((module) => ({
			default: module.UpdateToastWindow,
		})),
	"capture-picker": () => import("./components/capture-picker/CapturePicker"),
	"after-recording-card": () => import("./components/launch/AfterRecordingCardWindow"),
	editor: () => import("./components/video-editor/EditorWindow"),
};

const preloadedWindowComponents = new Map<string, ComponentType>();

export async function preloadWindowComponent(windowType: string): Promise<void> {
	const load = windowLoaders[windowType];
	if (!load) return;
	try {
		preloadedWindowComponents.set(windowType, (await load()).default);
	} catch (error) {
		// Rendering falls back to the lazy component, which retries the import.
		console.warn(`Failed to preload ${windowType} window module:`, error);
	}
}

// Used only when preloading a window's module failed: the lazy component retries the import.
const lazyWindowComponents = new Map(
	Object.entries(windowLoaders).map(([windowType, load]) => [windowType, lazy(load)]),
);

function EditorStartupSkeleton() {
	return getStartupView() === "home" ? <HomeLoadingSkeleton /> : <EditorLoadingSkeleton />;
}

/** The window for a URL without a known window type. */
function AppSplash() {
	const { t } = useI18n();
	return (
		<div className="flex h-full w-full items-center justify-center bg-editor-bg text-foreground">
			<Card className="flex-row items-center gap-4 px-6 py-5">
				<img
					src="/app-icons/framelo-128.png"
					alt={t("app.name", "Framelo")}
					className="size-12 rounded-xl"
				/>
				<div>
					<h1 className="text-xl font-semibold tracking-tight">
						{t("app.name", "Framelo")}
					</h1>
					<p className="text-sm text-muted">
						{t("app.subtitle", "Screen recording and editing")}
					</p>
				</div>
			</Card>
		</div>
	);
}

export default function App() {
	const [windowType] = useState(
		() => new URLSearchParams(window.location.search).get("windowType") || "",
	);
	const { t } = useI18n();

	useEffect(() => {
		document.documentElement.dataset.windowType = windowType;

		if (
			windowType === "hud-overlay" ||
			windowType === "source-selector" ||
			windowType === "countdown" ||
			windowType === "update-toast" ||
			windowType === "capture-picker" ||
			windowType === "after-recording-card"
		) {
			document.body.style.background = "transparent";
			document.documentElement.style.background = "transparent";
			document.getElementById("root")?.style.setProperty("background", "transparent");
		}

		if (windowType === "hud-overlay") {
			document.documentElement.classList.add("hud-overlay-window");
			document.body.classList.add("hud-overlay-window");
			document.getElementById("root")?.classList.add("hud-overlay-window");
			window.electronAPI.hudOverlaySetIgnoreMouse(true);
		} else if (windowType === "update-toast") {
			document.documentElement.style.overflow = "visible";
			document.body.style.overflow = "visible";
			document.getElementById("root")?.style.setProperty("overflow", "visible");
		}
	}, [windowType]);

	useEffect(() => {
		document.title =
			windowType === "editor"
				? t("app.editorTitle", "Framelo Editor")
				: t("app.name", "Framelo");
	}, [windowType, t]);

	const WindowComponent =
		preloadedWindowComponents.get(windowType) ?? lazyWindowComponents.get(windowType);

	return (
		<Suspense fallback={windowType === "editor" ? <EditorStartupSkeleton /> : null}>
			{WindowComponent ? <WindowComponent /> : <AppSplash />}
		</Suspense>
	);
}
