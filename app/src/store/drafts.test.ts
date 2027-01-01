// @vitest-environment jsdom
import { expect, it } from "vitest";
import { extractSecret, loadDrafts, mention, quote, saveDraft } from "./drafts";

it("restores unsent content while excluding optimistic messages and credentials",()=>{
  saveDraft("one",{draft:"hello",files:["one.txt"],pending:[{id:1,text:"sent",after:0}]});
  expect(loadDrafts().one).toEqual({draft:"hello",files:["one.txt"],pending:[]});
  saveDraft("one",{draft:"api_key = sensitive",files:[],pending:[]});
  expect(loadDrafts()).toEqual({});
});
it("recognizes references at the caret and quotes multiline replies",()=>{
  expect(mention("open @src/lib now",13)).toEqual({kind:"@",query:"src/lib",start:5});
  expect(mention("a@b",3)).toBeNull();
  expect(mention("#32",3)).toMatchObject({kind:"#",query:"32"});
  expect(quote("one\ntwo")).toEqual("> one\n> two\n\n");
  expect(extractSecret("use sk-ant-1234567890abcdef1234 now")).toEqual({
    value: "sk-ant-1234567890abcdef1234",
    suggestedName: "ANTHROPIC_API_KEY",
  });
});
