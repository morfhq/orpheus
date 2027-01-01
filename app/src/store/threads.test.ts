import type { Agent } from "../lib/ipc";
import { expect, it } from "vitest";
import { moveBefore, organize } from "./threads";
it("preserves pins and custom order and lets permission requests break through snooze",()=>{
 const list = [{id:"a"},{id:"b"},{id:"c",state:"needs_you"},{id:"d"}] as Agent[];
 const marks = {a:{until:10},c:{until:10},d:{pin:true,group:"ship"}};
 const ordered = organize(list,marks,5,false);
 expect(ordered.map(a=>a.id)).toEqual(["d","b","c"]);
 const moved=moveBefore(ordered,marks,"c","d");
 expect(moved.c.group).toBe("ship");
 expect(organize(list,moved,10,false).map(a=>a.id)).toEqual(["c","d","b","a"]);
 expect(moveBefore(list,marks,"outside","a")).toBe(marks);
});
