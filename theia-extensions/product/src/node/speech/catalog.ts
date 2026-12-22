import { SpeechModelId } from '../../common/speech-service';
export interface SpeechArtifact { path: string; bytes: number; sha256: string; }
export interface SpeechModelArtifact { id: SpeechModelId; name: string; repository: string; revision: string; files: SpeechArtifact[]; }
/** Pinned multilingual Parakeet weights; Q8 matches the MeetScribe engine. */
export const speechModels: SpeechModelArtifact[] = [
  {
    "id": "parakeet-v3-q8",
    "name": "Parakeet TDT 0.6B v3",
    "repository": "ggml-org/parakeet-GGUF",
    "revision": "35156454d1a39de06863303dd209fd2bed6ee079",
    "files": [
      {
        "path": "ggml-parakeet-tdt-0.6b-v3-q8_0.bin",
        "bytes": 668757119,
        "sha256": "4d64e9e96c2792186d072fde0034df0ad670cf680a2f53069052ead827fd600e"
      }
    ]
  }
];
