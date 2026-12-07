# Converte os GeoTIFF do WorldClim 2.1 (5') em float32 bruto little-endian,
# 4320x2160, com NaN onde não há dado (oceano). O comando Go lê esses .f32
# sem depender de uma biblioteca de GeoTIFF.
#
#   uv run --with tifffile --with imagecodecs --with numpy prep.py
import numpy as np, tifffile

for name in ["elev", "bio_1", "bio_12"]:
    a = tifffile.imread(f"data/wc2.1_5m_{name}.tif").astype(np.float32)
    a[a < -1e4] = np.nan  # -3.4e38 (clima) e -32768 (elevação)
    assert a.shape == (2160, 4320), a.shape
    a.astype("<f4").tofile(f"data/{name}.f32")
    print(name, a.shape, np.nanmin(a), np.nanmax(a), np.isnan(a).mean())
