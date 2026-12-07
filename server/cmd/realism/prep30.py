# Converte o WorldClim 2.1 a 30" (~1 km) em int16 bruto little-endian, recortado
# entre 75°N e 56°S (15720 linhas x 43200 colunas), para as escalas finas
# (abaixo de 40 km) do comando Go, que lê blocos desses arquivos sob demanda
# em vez de carregá-los inteiros (cada um tem 1,3 GB).
#
# Valores: altitude em m, temperatura em décimos de °C, precipitação em mm;
# -32768 onde não há dado (oceano).
#
# Os .tif vêm de https://geodata.ucdavis.edu/climate/worldclim/2_1/base/:
# wc2.1_30s_elev.zip inteiro, e só bio_1 e bio_12 de dentro de
# wc2.1_30s_bio.zip (10 GB; extraídos por faixas HTTP com remotezip).
# Guarde-os FORA do OneDrive (são vários GB) e rode, na pasta deles:
#
#   uv run --with tifffile --with imagecodecs --with numpy --with zarr prep30.py
import numpy as np, tifffile, zarr

ROW0, ROWS, COLS = 15 * 120, 131 * 120, 43200  # 90-75 = 15°, 75+56 = 131°
CHUNK = 1200

for name, out, scale in [("elev", "elev30.i16", 1), ("bio_1", "bio_1_30.i16", 10), ("bio_12", "bio_12_30.i16", 1)]:
    with tifffile.imread(f"wc2.1_30s_{name}.tif", aszarr=True) as store:
        a = zarr.open(store, mode="r")
        assert a.shape == (21600, COLS), a.shape
        with open(out, "wb") as f:
            for r in range(ROW0, ROW0 + ROWS, CHUNK):
                block = np.asarray(a[r:min(r + CHUNK, ROW0 + ROWS)], dtype=np.float32)
                bad = (block < -1e4) | ~np.isfinite(block)
                v = np.where(bad, -32768, np.clip(np.rint(block * scale), -32767, 32767))
                f.write(v.astype("<i2").tobytes())
        print(name, "ok", flush=True)
