<template>
    <div class="ship-info">
        <div class="ship-info-item">
            <span class="ship-info-item-label">船舶名称：</span>
            <span class="ship-info-item-value">{{ ship?.vessel_name || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">船舶编号：</span>
            <span class="ship-info-item-value">{{ ship?.mmsi || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">呼号：</span>
            <span class="ship-info-item-value">{{ ship?.call_sign || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">船舶类型：</span>
            <span class="ship-info-item-value">{{ ship?.ship_type || '-' }}</span>
        </div>                                                         
    </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { searchShipInfo } from '@/api/ais';
import { watch } from 'vue';
const props = defineProps({
    mmsi: {
        type: String,
        required: true
    }
});
const ship = ref(null);
onMounted(async () => {
    const res = await searchShipInfo(props.mmsi);
    ship.value = res.data;
    console.log("111111111111111", ship.value);
});
watch(props.mmsi, async (newMmsi) => {
    const res = await searchShipInfo(newMmsi);
    ship.value = res.data;
    console.log("111111111111111", ship.value);
});
</script>