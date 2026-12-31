import { App, getAllTags, TFile } from "obsidian";
import { Character } from "../types";

export function nfc(value: string): string {
  return value.normalize("NFC");
}

export function normalizeCharacterKey(value: string): string {
  return nfc(value).trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

/** Character ID derived from the note filename. Keeps Unicode (e.g. Japanese names). */
export function makeCharacterId(basename: string): string {
  return nfc(basename).trim().toLowerCase().replace(/\s+/g, "-");
}

function parseExcludedFolders(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((folder) => nfc(folder).trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);
}

function isInExcludedFolder(filePath: string, folders: string[]): boolean {
  const path = nfc(filePath);
  return folders.some((folder) => path === folder || path.startsWith(`${folder}/`));
}

function extractAliases(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string");
  }
  if (typeof value === "string") {
    return value.split(",");
  }
  return [];
}

const NAMED_COLORS: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  pink: "#ffc0cb",
  gray: "#808080",
  grey: "#808080",
  aqua: "#00ffff",
  cyan: "#00ffff",
  aquamarine: "#7fffd4",
  hotpink: "#ff69b4",
  gold: "#ffd700",
};

function normalizeColor(value: string | undefined, fallbackName: string): string {
  if (typeof value === "string") {
    const v = value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) return v;
    if (/^#[0-9a-fA-F]{3}$/.test(v)) {
      return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
    }
    if (/^#[0-9a-fA-F]{8}$/.test(v)) return v.slice(0, 7);
    const named = NAMED_COLORS[v.toLowerCase()];
    if (named) return named;
  }
  return generateColor(fallbackName);
}

export function findCharacter(characters: Character[], key: string | undefined | null): Character | null {
  if (!key) return null;
  let raw = nfc(key).trim();
  if (!raw) return null;

  const wiki = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/.exec(raw);
  if (wiki) raw = wiki[1].trim();

  const target = normalizeCharacterKey(raw);
  const slugTarget = makeCharacterId(raw);

  for (const char of characters) {
    if (normalizeCharacterKey(char.id) === target) return char;
    if (normalizeCharacterKey(char.name) === target) return char;
    if (slugTarget && makeCharacterId(char.id) === slugTarget) return char;
    if (
      char.aliases?.some(
        (alias) =>
          normalizeCharacterKey(alias) === target ||
          (slugTarget && makeCharacterId(alias) === slugTarget)
      )
    ) {
      return char;
    }
  }

  return null;
}

export function getVaultCharacters(
  app: App,
  characterTag: string,
  avatarProperty = "avatar",
  excludeFolders = ""
): Character[] {
  const tag = characterTag.startsWith("#") ? characterTag : `#${characterTag}`;
  const excluded = parseExcludedFolders(excludeFolders);

  return app.vault
    .getMarkdownFiles()
    .filter((file) => {
      if (isInExcludedFolder(file.path, excluded)) return false;
      const cache = app.metadataCache.getFileCache(file);
      if (!cache) return false;
      const tags: string[] = getAllTags(cache) ?? [];
      return tags.includes(tag);
    })
    .map((file) => {
      const cache = app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter ?? {};

      const base = nfc(file.basename).trim();
      const fmName = typeof fm.name === "string" ? fm.name.trim() : "";
      const displayName = typeof fm.displayName === "string" ? fm.displayName.trim() : "";
      const name = displayName || fmName || base;

      const rawColor = typeof fm.color === "string" ? fm.color : undefined;
      const color = normalizeColor(rawColor, base);

      const id = makeCharacterId(base);

      const aliases = new Set<string>();
      const addAlias = (value: string) => {
        const trimmed = nfc(value).trim();
        if (trimmed) aliases.add(trimmed);
      };
      addAlias(base);
      addAlias(fmName);
      addAlias(displayName);
      extractAliases(fm.aliases).forEach(addAlias);

      // 1. The first embedded image whose filename starts with "tat-avatar-" (the original behaviour, and it
      //    always wins, so an avatar that shows today never changes).
      // 2. Only if there's no such embed: the avatar property (path or [[link]]), e.g. set by Make-a-Wiki.
      const avatarFile =
        resolveAvatarEmbed(app, file, cache?.embeds ?? []) ??
        resolveAvatarProperty(app, file, avatarProperty ? fm[avatarProperty] : undefined);
      const avatarPath = avatarFile?.path;

      return {
        id,
        name,
        color,
        noteLink: `[[${file.basename}]]`,
        avatarPath,
        aliases: Array.from(aliases),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"]);

/** The avatar property as an image file in the vault, or null (URLs, lists, notes, missing files are ignored). */
function resolveAvatarProperty(app: App, file: TFile, value: unknown): TFile | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const linkpath = value.trim().replace(/^!?\[\[|\]\]$/g, "").split("|")[0].trim();
  if (!linkpath) return null;
  const direct = app.vault.getAbstractFileByPath(linkpath);
  const target = direct instanceof TFile ? direct : app.metadataCache.getFirstLinkpathDest(linkpath, file.path);
  return target instanceof TFile && IMAGE_EXTENSIONS.has(target.extension.toLowerCase()) ? target : null;
}

function resolveAvatarEmbed(app: App, file: TFile, embeds: { link: string }[]): TFile | null {
  const avatarEmbed = embeds.find((e) => {
    const filename = e.link.split("/").pop() ?? e.link;
    return /^tat-avatar-/i.test(filename);
  });
  if (!avatarEmbed) return null;
  const linked = app.metadataCache.getFirstLinkpathDest(avatarEmbed.link, file.path);
  return linked instanceof TFile ? linked : null;
}

function generateColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return hslToHex(hue, 65, 62);
}

function hslChannel(h: number, a: number, ln: number, n: number): string {
  const k: number = (n + h / 30) % 12;
  const minVal: number = Math.min(k - 3, 9 - k, 1);
  const maxVal: number = Math.max(minVal, -1);
  const c: number = ln - a * maxVal;
  const byte: number = Math.round(255 * c);
  const hexStr: string = byte.toString(16);
  const padded: string = hexStr.padStart(2, "0");
  return padded;
}

function hslToHex(h: number, s: number, l: number): string {
  const sn: number = s / 100;
  const ln: number = l / 100;
  const a: number = sn * Math.min(ln, 1 - ln);
  return `#${hslChannel(h, a, ln, 0)}${hslChannel(h, a, ln, 8)}${hslChannel(h, a, ln, 4)}`;
}
