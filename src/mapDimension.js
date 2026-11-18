import * as Cesium from 'cesium';

/** Preserve the viewed region while switching the existing terrain globe to 2D/3D. */
export function setMapDimension(viewer, dimension, fallbackCoordinates) {
  if (!viewer || viewer.isDestroyed() || !['2d', '3d'].includes(dimension)) return null;
  viewer.camera.cancelFlight();
  viewer.scene.completeMorph();
  const center = new Cesium.Cartesian2(viewer.canvas.clientWidth / 2, viewer.canvas.clientHeight / 2);
  const ray = viewer.camera.getPickRay(center);
  const ground = (ray && viewer.scene.globe.pick(ray, viewer.scene))
    || viewer.camera.pickEllipsoid(center, viewer.scene.globe.ellipsoid);
  const location = ground ? Cesium.Cartographic.fromCartesian(ground)
    : Cesium.Cartographic.fromDegrees(fallbackCoordinates?.longitude ?? 70.48465, fallbackCoordinates?.latitude ?? 22.71558);
  const range = Cesium.Math.clamp(viewer.camera.positionCartographic.height, 3200, 100000);
  const longitude = Cesium.Math.toDegrees(location.longitude);
  const latitude = Cesium.Math.toDegrees(location.latitude);
  if (dimension === '2d') {
    viewer.scene.morphTo2D(0);
    viewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, range) });
  } else {
    viewer.scene.morphTo3D(0);
    viewer.camera.lookAt(Cesium.Cartesian3.fromDegrees(longitude, latitude, location.height),
      new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-50), range));
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  }
  viewer.scene.requestRender();
  return viewer.scene.mode === Cesium.SceneMode.SCENE2D ? '2d' : '3d';
}
