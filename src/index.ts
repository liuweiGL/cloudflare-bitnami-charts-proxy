/**
 * Welcome to Cloudflare Workers! This is your first worker.
 *
 * - Run `npm run dev` in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run `npm run deploy` to publish your worker
 *
 * Bind resources to your worker in `wrangler.toml`. After adding bindings, a type definition for the
 * `Env` object can be regenerated with `npm run cf-typegen`.
 *
 * Learn more at https://developers.cloudflare.com/workers/
 */
const BITNAMI_REPOSITORY_URL = 'https://charts.bitnami.com';
const DOCKER_REGISTRY = 'registry-1.docker.io';
const MIRRIR_REGISTRY = 'docker.1ms.run';
const MAX_VERSIONS_PER_CHART = 3;

interface VersionBlock {
	start: number;
	end: number;
	version: string;
}

interface Range {
	start: number;
	end: number;
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const { pathname, search, hash, username, password } = URL.parse(request.url) as URL
		const targetUrl = new URL(BITNAMI_REPOSITORY_URL);
		targetUrl.username = username;
		targetUrl.password = password;
		targetUrl.pathname = pathname;
		targetUrl.search = search;
		targetUrl.hash = hash;
		const headers = new Headers(request.headers);
		const response = await fetch(targetUrl, {
			headers: headers,
		})
		const text = await response.text()
		const filteredText = /\/index\.ya?ml$/.test(pathname) ? filterIndexContent(text) : text
		const result = filteredText.replaceAll(DOCKER_REGISTRY, MIRRIR_REGISTRY)
		return new Response(result);
	},
} satisfies ExportedHandler<Env>;

function filterIndexContent(content: string): string {
	const entriesStart = findEntriesStart(content);
	if (entriesStart === -1) {
		return content;
	}
	const entriesEnd = findEntriesEnd(content, entriesStart);
	const deletedRanges = collectDeletedVersionRanges(content, entriesStart, entriesEnd);
	if (deletedRanges.length === 0) {
		return content;
	}
	return removeRanges(content, deletedRanges);
}

function findEntriesStart(content: string): number {
	const entriesLine = /^entries:[ \t]*$/m.exec(content);
	return entriesLine ? entriesLine.index + entriesLine[0].length : -1;
}

function findEntriesEnd(content: string, entriesStart: number): number {
	const topLevelKey = /^[^\s#]/gm;
	topLevelKey.lastIndex = entriesStart;
	const nextTopLevelKey = topLevelKey.exec(content);
	return nextTopLevelKey ? nextTopLevelKey.index : content.length;
}

function collectDeletedVersionRanges(content: string, entriesStart: number, entriesEnd: number): Range[] {
	const chartKey = /^ {2}[^\s#-][^:\n]*:[ \t]*$/gm;
	chartKey.lastIndex = entriesStart;
	const chartStarts: number[] = [];
	let chartMatch: RegExpExecArray | null;
	while ((chartMatch = chartKey.exec(content)) !== null && chartMatch.index < entriesEnd) {
		chartStarts.push(chartMatch.index);
	}

	const deletedRanges: Range[] = [];
	chartStarts.forEach((chartStart, index) => {
		const chartEnd = index + 1 < chartStarts.length ? chartStarts[index + 1] : entriesEnd;
		const versionBlocks = parseVersionBlocks(content, chartStart, chartEnd);
		if (versionBlocks.length <= MAX_VERSIONS_PER_CHART) {
			return;
		}
		const keptBlocks = selectLatestVersionBlocks(versionBlocks, MAX_VERSIONS_PER_CHART);
		for (const block of versionBlocks) {
			if (!keptBlocks.has(block)) {
				deletedRanges.push({ start: block.start, end: block.end });
			}
		}
	});
	return deletedRanges;
}

function parseVersionBlocks(content: string, start: number, end: number): VersionBlock[] {
	const itemStart = /^ {2}- /gm;
	itemStart.lastIndex = start;
	const blockStarts: number[] = [];
	let itemMatch: RegExpExecArray | null;
	while ((itemMatch = itemStart.exec(content)) !== null && itemMatch.index < end) {
		blockStarts.push(itemMatch.index);
	}

	const versionField = /^ {4}version:[ \t]*(\S+)[ \t]*$/gm;
	return blockStarts.map((blockStart, index) => {
		const blockEnd = index + 1 < blockStarts.length ? blockStarts[index + 1] : end;
		versionField.lastIndex = blockStart;
		const versionMatch = versionField.exec(content);
		const version = versionMatch && versionMatch.index < blockEnd ? versionMatch[1] : '';
		return { start: blockStart, end: blockEnd, version };
	});
}

function selectLatestVersionBlocks(blocks: VersionBlock[], limit: number): Set<VersionBlock> {
	const sortedBlocks = [...blocks].sort((a, b) => compareVersions(b.version, a.version));
	return new Set(sortedBlocks.slice(0, limit));
}

function compareVersions(a: string, b: string): number {
	const versionA = parseVersion(a);
	const versionB = parseVersion(b);
	if (!versionA || !versionB) {
		return 0;
	}
	for (let index = 0; index < versionA.length; index++) {
		if (versionA[index] !== versionB[index]) {
			return versionA[index] - versionB[index];
		}
	}
	return 0;
}

function parseVersion(version: string): [number, number, number] | null {
	const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version);
	if (!match) {
		return null;
	}
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function removeRanges(content: string, ranges: Range[]): string {
	const parts: string[] = [];
	let cursor = 0;
	for (const range of ranges) {
		parts.push(content.slice(cursor, range.start));
		cursor = range.end;
	}
	parts.push(content.slice(cursor));
	return parts.join('');
}
