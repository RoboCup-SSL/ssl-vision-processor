<script lang="ts">
  // YuvPositionPane bound the way ColorPanel binds it: color is
  // colors[selectedClass]. The colors are printed for the test to read.
  import { untrack } from "svelte";
  import YuvPositionPane from "../config/YuvPositionPane.svelte";
  import type { ColorClass, RGB } from "../color.svelte";

  interface Props {
    colors: Record<ColorClass, RGB>;
    selectedClass?: ColorClass;
  }

  let { colors: initial, selectedClass: initialClass = "orange" }: Props =
    $props();

  // Copied once: the harness owns them from here, as ColorPanel does.
  let colors = $state(untrack(() => structuredClone($state.snapshot(initial))));
  let selectedClass = $state<ColorClass>(untrack(() => initialClass));
</script>

<YuvPositionPane
  bind:color={colors[selectedClass]}
  {colors}
  bind:selectedClass
/>
<pre data-testid="colors">{JSON.stringify(colors)}</pre>
