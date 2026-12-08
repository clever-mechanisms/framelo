export function normalizeSpeech(text: string) {
	return text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

const phrases = [
	"look here",
	"look at",
	"click on",
	"click here",
	"tap on",
	"notice",
	"over here",
	"right here",
	"for example",
	"as you can see",
	"check out",
	"right there",
	"down here",
	"up here",
	"schau hier",
	"hier klicken",
	"klick auf",
	"beachte",
	"zum beispiel",
	"hier oben",
	"hier unten",
	"siehst du",
	"genau hier",
	"mira aquí",
	"haz clic en",
	"clic aquí",
	"fíjate",
	"por ejemplo",
	"aquí mismo",
	"observa",
	"justo aquí",
	"regarde ici",
	"clique sur",
	"cliquez sur",
	"remarque",
	"par exemple",
	"juste ici",
	"ici même",
	"regarde là",
];

export const deicticPhrases = new Set(phrases.map(normalizeSpeech));

const actions = new Set(
	"open click select under choose press tap enable disable toggle ouvrir ouvrez cliquez clique sous activer abra abre abrir pulsa selecciona bajo offne offnen wahle wahlen unter klick klicke".split(
		" ",
	),
);

const stop = new Set([
	...phrases.flatMap((p) => normalizeSpeech(p).split(" ")),
	...actions,
	..."the and this that those these with from then into its is it a an to of at in on we i you can will have just there now our your here see button menu".split(
		" ",
	),
	..."der die das den dem des ein eine und ist mit von wir sie ihr jetzt dann diesen diese dieses einem".split(
		" ",
	),
	..."el la los las un una que con del esta este esto esa ese para como ahora entonces podemos".split(
		" ",
	),
	..."le la les des du une un et est ce cet cette ces dans pour vous nous avec maintenant puis".split(
		" ",
	),
]);

export function hasLabelAction(text: string) {
	return normalizeSpeech(text)
		.split(" ")
		.some((token) => actions.has(token));
}

function labelToken(raw: string) {
	const token = normalizeSpeech(raw);
	if (stop.has(token)) return null;
	return token.length >= 3 || /^[A-Z0-9]{2}$/.test(raw) ? token : null;
}

type TimedWord = { text: string; startMs: number; endMs: number };
const rawTokens = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];

export function hasSpokenLabel(text: string) {
	return rawTokens(text).some((word) => labelToken(word) !== null);
}

export function spokenLabelPhrases(words: readonly TimedWord[]) {
	const phrases: TimedWord[] = [];
	let preceding: TimedWord[] = [];
	for (const word of words) {
		for (const raw of rawTokens(word.text)) {
			const token = labelToken(raw);
			if (!token) {
				preceding = [];
				continue;
			}
			preceding = [...preceding.slice(-2), { ...word, text: token }];
			for (let i = 0; i < preceding.length; i++) {
				phrases.push({
					text: preceding
						.slice(i)
						.map((w) => w.text)
						.join(" "),
					startMs: preceding[i].startMs,
					endMs: word.endMs,
				});
			}
		}
	}
	return phrases;
}

function similarity(a: string, b: string) {
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) {
			row.push(
				Math.min(
					row[j - 1] + 1,
					previous[j] + 1,
					previous[j - 1] + Number(a[i - 1] !== b[j - 1]),
				),
			);
		}
		previous = row;
	}
	return 1 - previous[b.length] / Math.max(a.length, b.length);
}

export function labelSimilarity(label: string, phrase: string) {
	if (label === phrase) return 1;
	if (phrase.length >= 3 && (" " + label + " ").includes(" " + phrase + " ")) return 0.9;
	const length = Math.max(label.length, phrase.length);
	if (length > 64 || Math.abs(label.length - phrase.length) > length * 0.2) return 0;
	const score = similarity(label, phrase);
	return score >= (Math.min(label.length, phrase.length) >= 5 ? 0.8 : 0.9) ? score : 0;
}
