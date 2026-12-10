package soundscapes

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("Soundscape portable archives", func() {
	var ctx context.Context
	var service *Service

	BeforeEach(func() {
		ctx = GinkgoT().Context()
		service = NewService(nil, NewStore(GinkgoT().TempDir()), fakeProber{})
	})

	It("round-trips a scene and deduplicates its audio on import", func() {
		asset, _, err := service.CreateAsset(ctx, "rain.flac", bytes.NewBufferString("rain-audio"), Asset{Name: "Rain"})
		Expect(err).NotTo(HaveOccurred())
		pool, err := service.SavePool(ctx, Pool{Name: "Rain variants", Assets: []WeightedAsset{{Asset: asset.ID, Weight: 1}}})
		Expect(err).NotTo(HaveOccurred())
		scene, err := service.SaveScene(ctx, Scene{Name: "Forest", Published: true, Voices: []Voice{
			{Key: "rain", Kind: "ambient", Sound: &SoundRef{Asset: asset.ID}},
			{Key: "drops", Kind: "oneShot", Sound: &SoundRef{Pool: pool.ID}},
		}}, "")
		Expect(err).NotTo(HaveOccurred())
		var output bytes.Buffer
		_, err = service.ExportScene(scene.ID, &output)
		Expect(err).NotTo(HaveOccurred())
		archive, err := zip.NewReader(bytes.NewReader(output.Bytes()), int64(output.Len()))
		Expect(err).NotTo(HaveOccurred())
		names := []string{}
		for _, entry := range archive.File {
			names = append(names, entry.Name)
		}
		Expect(names).To(ContainElements("manifest.json", "assets/"+asset.ID+".json", "pools/"+pool.ID+".json"))

		root := GinkgoT().TempDir()
		Expect(extractArchiveBytes(output.Bytes(), root)).To(Succeed())
		importedStore := NewStore(GinkgoT().TempDir())
		importedService := NewService(nil, importedStore, fakeProber{})
		plan, err := importedService.importPortable(ctx, filepath.Join(root, "files"), false)
		Expect(err).NotTo(HaveOccurred())
		Expect(importedService.commitImportPlan(ctx, plan)).To(Succeed())
		imported, err := importedStore.Scene(plan.scene.ID)
		Expect(err).NotTo(HaveOccurred())
		Expect(imported.ID).NotTo(Equal(scene.ID))
		Expect(imported.Published).To(BeFalse())
		assets, err := importedStore.Assets()
		Expect(err).NotTo(HaveOccurred())
		Expect(assets).To(HaveLen(1))
		manifest, err := importedService.Resolve(ctx, imported.ID, false)
		Expect(err).NotTo(HaveOccurred())
		Expect(manifest.Pools).To(HaveLen(1))
		Expect(manifest.Assets).To(HaveLen(1))
	})

	It("rejects traversal, backslashes, and duplicate archive entries", func() {
		for _, name := range []string{"../outside", "/absolute", `folder\\outside`} {
			var output bytes.Buffer
			writer := zip.NewWriter(&output)
			entry, err := writer.Create(name)
			Expect(err).NotTo(HaveOccurred())
			_, err = io.WriteString(entry, "bad")
			Expect(err).NotTo(HaveOccurred())
			Expect(writer.Close()).To(Succeed())
			Expect(extractArchiveBytes(output.Bytes(), GinkgoT().TempDir())).To(MatchError(ContainSubstring("unsafe path")))
		}
		var output bytes.Buffer
		writer := zip.NewWriter(&output)
		_, err := writer.Create("assets/same.json")
		Expect(err).NotTo(HaveOccurred())
		_, err = writer.Create("assets/same.json")
		Expect(err).NotTo(HaveOccurred())
		Expect(writer.Close()).To(Succeed())
		Expect(extractArchiveBytes(output.Bytes(), GinkgoT().TempDir())).To(MatchError(ContainSubstring("duplicate entry")))
	})
})

func extractArchiveBytes(data []byte, destination string) error {
	archivePath := filepath.Join(destination, "archive.zip")
	if err := os.MkdirAll(destination, 0755); err != nil {
		return err
	}
	if err := os.WriteFile(archivePath, data, 0600); err != nil {
		return err
	}
	return extractArchive(archivePath, filepath.Join(destination, "files"))
}
