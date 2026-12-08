import { Description, Modal } from "@heroui/react";
import type { ReactNode } from "react";
import "./Onboarding.css";

export function OnboardingLayout({ children }: { children: ReactNode }) {
	return (
		<div className="flex h-full min-h-0 flex-col">
			<div
				data-onboarding-artwork
				className="relative m-2 mb-0 min-h-24 flex-1 overflow-hidden rounded-2xl sm:min-h-32"
			>
				<img
					src={`${import.meta.env.BASE_URL}onboarding/banner.png`}
					alt=""
					className="absolute inset-0 size-full object-cover object-center"
				/>
			</div>
			<div className="flex min-h-0 shrink flex-col overflow-hidden pb-4">{children}</div>
		</div>
	);
}

export function OnboardingBody({
	children,
	scrollable = true,
}: {
	children: ReactNode;
	scrollable?: boolean;
}) {
	return (
		<div
			data-onboarding-body
			className={`px-6 py-7 sm:px-10 sm:py-8 ${scrollable ? "min-h-0 flex-1 overflow-y-auto" : "shrink-0"}`}
		>
			<div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">{children}</div>
		</div>
	);
}

export function OnboardingHeader({
	title,
	description,
}: {
	title: ReactNode;
	description: string;
}) {
	return (
		<Modal.Header className="items-start gap-2 p-0 text-left">
			<div
				data-onboarding-brand
				className="mb-3 flex items-center gap-2.5"
				aria-label="Framelo"
			>
				<img
					src={`${import.meta.env.BASE_URL}app-icons/framelo-128.png`}
					alt=""
					className="size-10 rounded-xl"
				/>
				<span className="text-lg font-semibold tracking-tight">Framelo</span>
			</div>
			<Modal.Heading className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
				{title}
			</Modal.Heading>
			<Description className="text-sm leading-snug">{description}</Description>
		</Modal.Header>
	);
}

export function OnboardingFooter({ children }: { children: ReactNode }) {
	return (
		<Modal.Footer className="mt-0 shrink-0 px-6 pb-2 pt-3 sm:px-10">
			<div className="mx-auto flex w-full max-w-[560px] items-center justify-between gap-3 [&_.button]:h-11 [&_.button]:rounded-xl">
				{children}
			</div>
		</Modal.Footer>
	);
}
