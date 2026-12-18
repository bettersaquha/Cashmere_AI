<script setup lang="ts">
defineProps<{name:string}>()
const paths:Record<string,string>={
 sales:'M3 3v18h18M7 16v-5m5 5V6m5 10V9M6 7l5-4 5 2 5-3',
 scan:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M2 12h20M8 8v1m4-1v1m4-1v1m-8 6v1m4-1v1m4-1v1',
 world:'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0M3 12h18M12 3q-8 9 0 18q8-9 0-18',
 full:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
 exit:'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
 sun:'M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5M18.5 18.5 20 20M4 20l1.5-1.5M18.5 5.5 20 4',
 cloud:'M6 19a5 5 0 1 1 .5-10A7 7 0 0 1 20 11a4 4 0 0 1-1 8Z',
 bag:'M4 7h16l1 14H3L4 7Zm4 2V6a4 4 0 0 1 8 0v3',
 wool:'M4 16C1 12 3 7 7 6q1-4 5-3 4-1 5 3c5 1 6 8 2 11q-3 4-8 3-6 1-7-4ZM6 6l13 11M4 10l10 10M18 6l-6 5m8-2-5 5M4 21l4-4',
 reply:'M21 11a9 8 0 0 1-9 8q-2 0-4-.7L3 21l1.4-5.5A9 8 0 1 1 21 11ZM8 10h8m-8 4h5',
 sale:'M3 5h2l2 11h11l3-8H6m4 12h.01m7 0h.01',
 first:'M12 2 4 6v6q0 6 8 10 8-4 8-10V6ZM8.5 12l2 2 5-5',
 pin:'M12 22S4 14 4 9a8 8 0 0 1 16 0c0 5-8 13-8 13Zm3-13a3 3 0 1 0-6 0 3 3 0 0 0 6 0'
}
</script>
<template><svg viewBox="0 0 24 24" class="glyph" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7" aria-hidden="true"><path :d="paths[name]"/></svg></template>
