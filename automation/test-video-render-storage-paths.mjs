import assert from "node:assert/strict";
import { validateClientStoragePath } from "../automation/video-render-storage-paths.mjs";

const clientId="123e4567-e89b-42d3-a456-426614174000";
assert.equal(validateClientStoragePath(clientId,clientId+"/video-renders/final.mp4"),clientId+"/video-renders/final.mp4");
assert.equal(validateClientStoragePath(clientId,clientId+"/audio/music-track.wav"),clientId+"/audio/music-track.wav");
for (const value of [
  "../other-client/video.mp4",
  "other-client/video.mp4",
  clientId+"/../other-client/video.mp4",
  clientId+"//video.mp4",
  clientId+"/%2e%2e/secret.mp4",
  clientId+"/folder%2fsecret.mp4",
  clientId+"/folder\\\\secret.mp4",
  "/"+clientId+"/video.mp4",
  clientId+"/video.mp4?download=1",
  clientId+"/./video.mp4",
  ""
]) {
  assert.throws(()=>validateClientStoragePath(clientId,value),undefined,"must reject "+JSON.stringify(value));
}
assert.throws(()=>validateClientStoragePath("not-a-uuid",clientId+"/video.mp4"));
console.log("Video render client storage path tests passed.");
