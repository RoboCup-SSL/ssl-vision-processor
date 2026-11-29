<script lang="ts">
  import { untrack } from "svelte";
  import { plural } from "../text/common";
  import StatusAlert from "../StatusAlert.svelte";
  import RichText from "../RichText.svelte";
  import { app } from "../text/app";
  const text = app.dialogs;
  import { Button, Input, Label, Modal, P, Toast } from "flowbite-svelte";
  import {
    config,
    saveConfig,
    saveConfigAs,
    loadConfigFrom,
    reloadFromDisk,
    resolveRestart,
  } from "../config.svelte";
  import { fileDialogs } from "./fileDialogs.svelte";
  import ChangeList from "./ChangeList.svelte";

  // Mounted once at the shell root. The Modal class pins position/centering
  // itself -- flowbite-svelte's dialog theme ships with its fixed-position
  // variant commented out (see wizard/SetupWizard.svelte).
  const MODAL_CLASS = "fixed inset-0 m-auto";

  let changes = $derived(config.state?.changes ?? []);
  // A first save is worth making even with nothing changed: it confirms the
  // default field and starts publishing.
  let firstRun = $derived(config.state?.firstRun ?? false);
  let external = $derived(config.state?.external);
  let externalKey = $derived(external ? JSON.stringify(external) : "");
  let externalOpen = $derived(
    externalKey !== "" && externalKey !== fileDialogs.dismissedExternal,
  );

  let nameInput = $state("");

  // Only on opening: the state arrives anew every second, and would undo what
  // is being typed.
  $effect(() => {
    if (fileDialogs.saveAs || fileDialogs.load) {
      nameInput = untrack(() => config.state?.file) ?? "";
    }
  });

  function onKeydown(e: KeyboardEvent): void {
    // permanent refuses the first Escape only: Chrome closes a dialog on the
    // second whatever it's told, and this one needs an answer.
    if (e.key === "Escape" && config.restarted) {
      e.preventDefault();

      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      fileDialogs.save = true;
    }
  }

  async function confirmSave(): Promise<void> {
    const conflict = await saveConfig();
    fileDialogs.save = false;

    // A disk_changed conflict leaves state.external set, which opens the
    // external-change dialog below on its own.
    if (conflict && conflict.error !== "disk_changed") {
      config.error = conflict.message;
    }
  }

  async function confirmSaveAs(): Promise<void> {
    if (!nameInput) return;

    await saveConfigAs(nameInput);
    if (!config.error) fileDialogs.saveAs = false;
  }

  async function confirmLoad(): Promise<void> {
    if (!nameInput) return;

    await loadConfigFrom(nameInput);
    if (!config.error) fileDialogs.load = false;
  }

  async function overwriteDisk(): Promise<void> {
    await saveConfig(true);
  }

  function later(): void {
    fileDialogs.dismissedExternal = externalKey;
  }
</script>

<svelte:window onkeydown={onKeydown} />

<!-- Keyed on the message, so each new error is a fresh toast rather than one
     that was dismissed staying hidden. -->
{#if config.error}
  {#key config.error}
    <Toast
      color="red"
      class="fixed end-4 bottom-4 z-60 max-w-lg whitespace-pre-wrap"
      closeAriaLabel="Dismiss"
      onclose={() => {
        config.error = null;
      }}
    >
      {config.error}
    </Toast>
  {/key}
{/if}

<Modal
  bind:open={fileDialogs.save}
  title="Save configuration"
  size="lg"
  class={MODAL_CLASS}
>
  <P class="text-sm text-gray-600 dark:text-gray-400">
    <RichText text={text.writesTo(config.state?.path ?? "")} />
  </P>

  {#if firstRun}
    <StatusAlert color="yellow" class="p-2 text-sm">
      {text.firstRunNote}
    </StatusAlert>
  {/if}

  <!-- A first run saves the new file itself, changes or not. -->
  {#if changes.length === 0 && !firstRun}
    <P class="text-sm">{text.noChanges}</P>
  {:else}
    <ChangeList {changes} />
  {/if}

  <div
    class="flex justify-end gap-2 border-t border-gray-200 dark:border-gray-700 pt-4"
  >
    <Button
      color="alternative"
      onclick={() => {
        fileDialogs.save = false;
      }}>Cancel</Button
    >
    <Button
      disabled={(changes.length === 0 && !firstRun) || config.busy}
      onclick={confirmSave}
    >
      {#if firstRun}
        {text.saveAndPublish}
      {:else}
        Save {changes.length}
        {plural(changes.length, "change")}
      {/if}
    </Button>
  </div>
</Modal>

<Modal
  bind:open={fileDialogs.saveAs}
  title="Save configuration as"
  size="md"
  class={MODAL_CLASS}
>
  <div class="flex flex-col gap-1">
    <Label for="save-as-name">{text.fileName}</Label>
    <Input
      id="save-as-name"
      type="text"
      class="font-mono"
      bind:value={nameInput}
      placeholder="vision.yml"
    />
  </div>
  <P class="text-sm text-gray-600 dark:text-gray-400">
    {text.saveAsNote}
  </P>

  <div
    class="flex justify-end gap-2 border-t border-gray-200 dark:border-gray-700 pt-4"
  >
    <Button
      color="alternative"
      onclick={() => {
        fileDialogs.saveAs = false;
      }}>Cancel</Button
    >
    <Button disabled={!nameInput || config.busy} onclick={confirmSaveAs}
      >Save</Button
    >
  </div>
</Modal>

<Modal
  bind:open={fileDialogs.load}
  title="Load configuration"
  size="md"
  class={MODAL_CLASS}
>
  <div class="flex flex-col gap-1">
    <Label for="load-name">{text.fileName}</Label>
    <Input
      id="load-name"
      type="text"
      class="font-mono"
      bind:value={nameInput}
      placeholder="vision.yml"
    />
  </div>

  {#if changes.length > 0}
    <StatusAlert color="yellow" class="p-2 text-sm">
      {text.loadDiscards(changes.length)}
    </StatusAlert>
  {:else}
    <P class="text-sm text-gray-600 dark:text-gray-400">
      {text.loadApplies}
    </P>
  {/if}

  <div
    class="flex justify-end gap-2 border-t border-gray-200 dark:border-gray-700 pt-4"
  >
    <Button
      color="alternative"
      onclick={() => {
        fileDialogs.load = false;
      }}>Cancel</Button
    >
    <Button disabled={!nameInput || config.busy} onclick={confirmLoad}
      >Load</Button
    >
  </div>
</Modal>

<Modal
  open={externalOpen}
  title="Configuration changed on disk"
  size="lg"
  class={MODAL_CLASS}
  dismissable={false}
>
  <P class="text-sm">
    <RichText text={text.editedOutside(config.state?.path ?? "")} />
  </P>

  {#if external?.error}
    <StatusAlert color="red" class="p-2 text-sm">
      {text.cantLoad}
      <pre class="error-detail">{external.error}</pre>
    </StatusAlert>
  {:else if external && external.changes.length > 0}
    <P class="text-sm text-gray-600 dark:text-gray-400">
      {text.wouldChange}
    </P>
    <ChangeList changes={external.changes} />
  {:else}
    <P class="text-sm text-gray-600 dark:text-gray-400">
      {text.formattingOnly}
    </P>
  {/if}

  {#if changes.length > 0}
    <StatusAlert color="yellow" class="p-2 text-sm">
      {text.unsavedConflict(changes.length)}
    </StatusAlert>
  {/if}

  <div
    class="flex justify-end gap-2 border-t border-gray-200 dark:border-gray-700 pt-4"
  >
    <Button color="alternative" onclick={later}>Later</Button>
    <Button color="alternative" disabled={config.busy} onclick={overwriteDisk}
      >Overwrite disk</Button
    >
    <Button
      disabled={Boolean(external?.error) || config.busy}
      onclick={reloadFromDisk}>Load from disk</Button
    >
  </div>
</Modal>

<Modal
  open={config.restarted !== null}
  permanent
  outsideclose={false}
  title={text.restarted.title}
  size="lg"
  class={MODAL_CLASS}
  dismissable={false}
>
  {#if config.restarted}
    <P class="text-sm">{text.restarted.lost}</P>

    {#if config.restarted.changes.length > 0}
      <ChangeList changes={config.restarted.changes} />
    {/if}
    {#if config.restarted.unsent}
      <P class="text-sm">{text.restarted.unsent}</P>
    {/if}
    {#if config.restarted.from}
      <StatusAlert color="yellow" class="p-2 text-sm">
        <RichText
          text={text.restarted.otherFile(
            config.restarted.from,
            config.state?.path ?? "",
          )}
        />
      </StatusAlert>
    {/if}

    <P class="text-sm text-gray-600 dark:text-gray-400">
      {text.restarted.choice}
    </P>
  {/if}

  <div
    class="flex justify-end gap-2 border-t border-gray-200 dark:border-gray-700 pt-4"
  >
    <Button
      color="alternative"
      onclick={() => {
        resolveRestart(false);
      }}>{text.restarted.theirs}</Button
    >
    <Button
      onclick={() => {
        resolveRestart(true);
      }}>{text.restarted.mine}</Button
    >
  </div>
</Modal>

<style>
  .error-detail {
    max-height: 30vh;
    overflow: auto;
    margin-top: 0.4rem;
    padding: 0.5rem;
    border-radius: 4px;
    background: rgb(255 255 255 / 0.6);
  }

  :global(.dark) .error-detail {
    background: rgb(0 0 0 / 0.3);
    font-size: 0.8rem;
    white-space: pre-wrap;
  }
</style>
