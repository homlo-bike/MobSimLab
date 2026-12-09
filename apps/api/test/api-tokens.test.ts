import { describe, expect, it } from "vitest";
import {
  API_PERMISSION_IDS,
  type ApiPermission,
  type ApiTokenCall,
  bearerApiToken,
  checkTokenProject,
  narrowToToken,
  newApiToken,
  tokenAllows,
  tokenProjectFilter,
  tokenSeesProject,
  withApiTokenCall,
} from "../src/iam/api-tokens";
import { ACTIONS } from "../src/iam/policy";

const call = (permissions: ApiPermission[], projects: string[] | null = null): ApiTokenCall => ({
  id: "t",
  name: "script",
  createdBy: "u",
  permissions: new Set(permissions),
  projects: projects ? new Set(projects) : null,
});

describe("API token permissions", () => {
  it("opens only the actions its permissions name", () => {
    const open = (p: ApiPermission[]) => ACTIONS.filter((a) => tokenAllows(new Set(p), a));
    expect(open(["projects:read"])).toEqual(["instance.read", "projects.read"]);
    expect(open(["projects:manage"])).toEqual(["instance.read", "projects.read", "projects.create"]);
    expect(open(["agents:assign"])).toEqual(["instance.read", "agents.manage"]);
    expect(open(["users:manage"])).toEqual(["instance.read", "users.manage"]);
    expect(open(["audit:read"])).toEqual(["instance.read", "audit.read"]);
    expect(open([])).toEqual([]);
  });

  it("never opens one's own session, setup, connecting agents or managing tokens, whatever it has", () => {
    const all = new Set(API_PERMISSION_IDS);
    for (const a of ["session.own", "setup.manage", "agents.connect", "tokens.manage"] as const)
      expect(tokenAllows(all, a)).toBe(false);
  });

  it("reads tokens only from a Bearer header with the API token prefix", () => {
    const t = newApiToken();
    expect(t).toMatch(/^msl_api_[A-Za-z0-9_-]{43}$/);
    expect(bearerApiToken(`Bearer ${t}`)).toBe(t);
    expect(bearerApiToken(`bearer ${t}`)).toBe(t);
    expect(bearerApiToken("Bearer msl_pat_abc")).toBeNull();
    expect(bearerApiToken(t)).toBeNull();
    expect(bearerApiToken(undefined)).toBeNull();
  });
});

describe("API token projects", () => {
  it("changes nothing for a person", () => {
    expect(tokenSeesProject("p1")).toBe(true);
    expect(() => checkTokenProject("p1", "manage")).not.toThrow();
    expect(tokenProjectFilter()).toBeNull();
  });

  it("hides projects outside its list and refuses changes without a write permission", () => {
    withApiTokenCall(call(["projects:read"], ["p1"]), () => {
      expect(tokenSeesProject("p1")).toBe(true);
      expect(tokenSeesProject("p2")).toBe(false);
      expect(() => checkTokenProject("p2", "read")).toThrow(/not found/);
      expect(() => checkTokenProject("p1", "read")).not.toThrow();
      expect(() => checkTokenProject("p1", "edit")).toThrow(/only read/);
      expect(() => checkTokenProject("p1", "comment")).toThrow(/only read/);
    });
  });

  it("needs projects:manage for members, sharing and deleting", () => {
    withApiTokenCall(call(["projects:write"]), () => {
      expect(() => checkTokenProject("any", "edit")).not.toThrow();
      expect(() => checkTokenProject("any", "manage")).toThrow(/may not manage/);
    });
    withApiTokenCall(call(["projects:manage"]), () => {
      expect(() => checkTokenProject("any", "manage")).not.toThrow();
    });
  });

  it("sees no project without a project permission", () => {
    withApiTokenCall(call(["users:manage"]), () => {
      expect(tokenSeesProject("p1")).toBe(false);
      expect(tokenProjectFilter()).toEqual({ only: [] });
    });
  });

  it("narrows an agent's project filter to its own projects", () => {
    withApiTokenCall(call(["projects:read"], ["a", "b", "c"]), () => {
      expect(narrowToToken(null)).toEqual({ only: ["a", "b", "c"] });
      expect(narrowToToken({ only: ["b", "z"] })).toEqual({ only: ["b"] });
      expect(narrowToToken({ except: ["a"] })).toEqual({ only: ["b", "c"] });
    });
    withApiTokenCall(call(["projects:read"]), () => {
      expect(narrowToToken({ except: ["a"] })).toEqual({ except: ["a"] });
    });
  });
});
