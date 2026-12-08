import { useEffect, useState } from "react";
import { PreferenceGroup, PreferencePage } from "@/components/ui/PreferenceLayout";
import { useI18n, useScopedT } from "@/contexts/I18nContext";

/** Preferences > About Framelo: app name, version and the fork notice. */
export function AboutPreferences() {
	const { t } = useI18n();
	const tSettings = useScopedT("settings");
	const [version, setVersion] = useState<string>();
	useEffect(() => {
		let active = true;
		void window.electronAPI
			.getAppVersion?.()
			.then((value) => {
				if (active) setVersion(value);
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, []);
	return (
		<PreferencePage title={tSettings("preferences.sections.about", "About Framelo")}>
			<PreferenceGroup
				footer={t(
					"common.app.forkNotice",
					"Framelo — a fork of Recordly by webadderall (AGPL-3.0)",
				)}
			>
				<div className="flex items-center gap-4 px-4 py-4">
					<img
						src={`${import.meta.env.BASE_URL}app-icons/framelo-64.png`}
						alt=""
						className="size-12 rounded-xl"
					/>
					<div className="flex min-w-0 flex-col gap-0.5">
						<span className="text-sm font-semibold">
							{t("common.app.name", "Framelo")}
						</span>
						<span className="text-xs text-muted">
							{t("common.app.subtitle", "Screen recording and editing")}
						</span>
						{version && (
							<span className="text-xs text-muted">
								{tSettings("preferences.about.version", "Version {{version}}", {
									version,
								})}
							</span>
						)}
					</div>
				</div>
				<div className="flex flex-col gap-1 px-4 py-3 text-xs text-muted">
					<span>Clever Mechanisms · GNU AGPL-3.0</span>
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
						<a
							href="https://getframelo.app"
							target="_blank"
							rel="noopener noreferrer"
							className="underline decoration-separator underline-offset-2 hover:text-foreground"
						>
							getframelo.app
						</a>
						<a
							href="https://github.com/clever-mechanisms/framelo"
							target="_blank"
							rel="noopener noreferrer"
							className="underline decoration-separator underline-offset-2 hover:text-foreground"
						>
							GitHub
						</a>
						<span className="select-text">support@clevermechanisms.dev</span>
					</div>
				</div>
			</PreferenceGroup>
		</PreferencePage>
	);
}
