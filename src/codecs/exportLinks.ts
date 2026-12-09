import type { ConfirmedCharacter, ConfirmedPsychube } from "../recognition/contract";
import { encodeFleetShareToken, FLEET_BASE_URL } from "./fleetCodec";
import { encodeRosterShareCode, ROSTER_BASE_URL } from "./rosterCodec";

export interface ExportLinks {
  rosterUrl: string | null;
  fleetUrl: string | null;
  characterCount: number;
  psychubeCount: number;
}

export function buildExportLinks(
  characters: readonly ConfirmedCharacter[],
  psychubes: readonly ConfirmedPsychube[],
  options: { showFutureSight?: boolean } = {},
): ExportLinks {
  const rosterUrl =
    characters.length > 0
      ? `${ROSTER_BASE_URL}#b=${encodeRosterShareCode(characters, undefined, {
          showFutureSight: options.showFutureSight,
        })}`
      : null;

  const fleetUrl =
    characters.length > 0 || psychubes.length > 0
      ? `${FLEET_BASE_URL}#p=${encodeFleetShareToken(characters, psychubes)}`
      : null;

  return {
    rosterUrl,
    fleetUrl,
    characterCount: characters.length,
    psychubeCount: psychubes.length,
  };
}
