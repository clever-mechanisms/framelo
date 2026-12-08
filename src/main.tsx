import { MotionConfig } from "motion/react";
import React from "react";
import ReactDOM from "react-dom/client";
import App, { preloadWindowComponent } from "./App.tsx";
import { I18nProvider } from "./contexts/I18nContext.tsx";
import { ThemeProvider } from "./contexts/ThemeContext.tsx";
import "./index.css";

// The capture picker covers whole displays, so it must never paint the app background.
if (new URLSearchParams(window.location.search).get("windowType") === "capture-picker") {
	document.documentElement.style.background = "transparent";
	document.body.style.background = "transparent";
}

// Not a top-level await: the window chunks import shared code from this entry chunk, so
// awaiting their dynamic import here would deadlock module evaluation in the built bundle.
void preloadWindowComponent(
	new URLSearchParams(window.location.search).get("windowType") ?? "",
).then(() => {
	ReactDOM.createRoot(document.getElementById("root")!).render(
		<React.StrictMode>
			<ThemeProvider>
				<I18nProvider>
					{/* Every motion animation follows the system "Reduce motion" setting. */}
					<MotionConfig reducedMotion="user">
						<App />
					</MotionConfig>
				</I18nProvider>
			</ThemeProvider>
		</React.StrictMode>,
	);
});
