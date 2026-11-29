<script lang="ts">
  import RichText from "../../RichText.svelte";
  import { Li, List, P } from "flowbite-svelte";
  import { config } from "../../config.svelte";
  import { wizard, wizardCameraCount } from "../wizard.svelte";
  import { cameraCount } from "../../cameraLayout";
  import { OPTIONAL_LINE_FIELDS } from "../../fieldConfigFields";
  import { wizard as text } from "../../text/wizard";

  let count = $derived(wizardCameraCount());
  let changes = $derived(
    config.doc ? count !== cameraCount(config.doc) : false,
  );

  let markings = $derived(
    OPTIONAL_LINE_FIELDS.filter((f) => wizard.draft.optionalFieldLines[f.key]),
  );
</script>

<div class="flex flex-col gap-3">
  <P class="text-sm text-gray-700 dark:text-gray-300">
    {text.review}
  </P>

  <List class="flex flex-col gap-1 text-sm text-gray-700 dark:text-gray-300">
    <Li>
      Field: {wizard.draft.field.fieldLength}mm x {wizard.draft.field
        .fieldWidth}mm
    </Li>
    <Li>
      Markings:
      {markings.length > 0 ? markings.map((f) => f.label).join(", ") : "none"}
    </Li>
    <Li>
      {text.finishCameras(count, changes)}
    </Li>
  </List>

  <P class="text-sm text-gray-600 dark:text-gray-400">
    <RichText
      text={text.applyNote(
        config.state?.path ?? "vision.yml",
        config.state?.firstRun ?? false,
      )}
    />
  </P>
</div>
