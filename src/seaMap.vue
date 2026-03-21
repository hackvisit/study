<template>
    <div id="earth"></div>
  </template>
  
  <script setup>
  import { onMounted } from "vue";
  import {
    Viewer,
    UrlTemplateImageryProvider,
    OpenStreetMapImageryProvider
  } from "cesium";
  
  import "cesium/Build/Cesium/Widgets/widgets.css";
  
  onMounted(() => {
  
    const viewer = new Viewer("earth", {
      imageryProvider: new OpenStreetMapImageryProvider({
        url: "https://a.tile.openstreetmap.org/"
      }),
      baseLayerPicker: false
    });
  
    // OpenSeaMap 海图图层
    const seamark = new UrlTemplateImageryProvider({
      url: "https://t1.openseamap.org/seamark/{z}/{x}/{y}.png",
      maximumLevel: 18
    });
  
    viewer.imageryLayers.addImageryProvider(seamark);
  
  });
  </script>
  
  <style>
  #earth{
    width:100%;
    height:100vh;
  }
  </style>