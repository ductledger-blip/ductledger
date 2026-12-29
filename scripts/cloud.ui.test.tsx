// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import { bindAccount, accountKey } from "../src/account";
import { newProject } from "../src/model";
import { getProject, save } from "../src/io";
import App from "../src/App";
import { CloudProjects } from "../src/CloudProjects";
import { cloudBackups } from "../src/cloud";
import {
  makeSampleItems,
  makeSampleRates,
  makeSampleSheets,
} from "../src/sampleLayout";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        getViewport: () => ({ width: 1000, height: 650 }),
        render: () => ({ promise: Promise.resolve() }),
      }),
    }),
  }),
}));
afterEach(cleanup);

test("cloud restore keeps the working copy, frozen sheets and PDFs, and deletion needs confirmation", async () => {
  const owner = crypto.randomUUID();
  bindAccount(owner);
  const project = newProject("QA building", "Lahore");
  project.documents.A = readFileSync(
    "public/samples/ductledger-rev-a.pdf",
  ).toString("base64");
  Object.assign(project.revs[0], {
    frozen: true,
    items: makeSampleItems("A"),
    sheets: makeSampleSheets("A"),
    rates: makeSampleRates("A"),
  });
  await save(project);
  localStorage.setItem(accountKey("dl-active"), project.id);
  const objects = new Map<string, ArrayBuffer>();
  const api = {
    list: async () => ({
      data: [...objects].map(([name, data]) => ({
        name: name.split("/")[1],
        created_at: new Date().toISOString(),
        metadata: { size: data.byteLength },
      })),
    }),
    upload: async (path: string, data: ArrayBuffer) => {
      objects.set(path, data);
      return { error: null };
    },
    download: async (path: string) => ({
      data: new Blob([objects.get(path)!]),
    }),
    remove: async ([path]: string[]) => ({
      data: objects.delete(path) ? [{}] : [],
    }),
  };
  const client = { storage: { from: () => api } } as any;
  render(<App cloudClient={client} />);
  const click = (name: string | RegExp) =>
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name }),
    );
  fireEvent.click(await screen.findByRole("button", { name: "Projects" }));
  click("Cloud backups");
  await screen.findByText("No cloud backups yet.");
  click("Save to cloud");
  await screen.findByText(/Backup saved/);
  expect([...objects.keys()][0]).toMatch(new RegExp("^" + owner + "/"));
  click("Restore");
  await screen.findByText("Cloud backup opened as a new project.");
  const fresh = localStorage.getItem(accountKey("dl-active"))!;
  expect(fresh).not.toBe(project.id);
  await waitFor(async () =>
    expect((await getProject(fresh))?.documents).toEqual(project.documents),
  );
  expect((await getProject(fresh))?.revs).toEqual(
    JSON.parse(JSON.stringify(project.revs)),
  );
  expect(await getProject(project.id)).toEqual(project);
  fireEvent.click(screen.getByRole("button", { name: "Cloud backups" }));
  await screen.findByText("Restore");
  click(/Delete cloud backup/);
  click("Cancel");
  expect(objects.size).toBe(1);
  click(/Delete cloud backup/);
  click("Delete backup");
  await screen.findByText("Cloud backup deleted.");
  expect(objects.size).toBe(0);
  expect(await getProject(fresh)).toBeTruthy();
});

test("an invalid backup or a failed upload cannot replace a local project", async () => {
  const restore = vi.fn();
  const cloud = {
    list: async () => ({
      more: false,
      items: [
        { name: "Test", created: "2026-01-01", key: "copy.gz", bytes: 63 },
      ],
    }),
    download: async () => ({ version: 2 }),
    remove: vi.fn(),
    upload: async () => {
      throw Error("Upload interrupted.");
    },
  };
  render(
    <CloudProjects
      cloud={cloud}
      project={newProject("Working", "")}
      restore={restore}
      close={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByText("Restore"));
  await screen.findByText(/Invalid backup/);
  fireEvent.click(screen.getByText("Save to cloud"));
  await screen.findByText(/Upload interrupted/);
  expect(restore).not.toHaveBeenCalled();
});

test("invalid object paths never reach storage", async () => {
  const download = vi.fn();
  const cloud = cloudBackups(
    { storage: { from: () => ({ download }) } } as any,
    "user-a",
  );
  await expect(cloud.download("../other/file.gz")).rejects.toThrow(
    "Invalid backup name",
  );
  expect(download).not.toHaveBeenCalled();
});
