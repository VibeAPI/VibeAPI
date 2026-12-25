package service

import (
	"context"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

const MaxSupportFileBytes int64 = 10 << 20

// Support attachments have their own private bucket and namespace. Do not mix
// them with payment proofs or generate unauthenticated/public object URLs.
type SupportStorage struct {
	dir    string
	bucket string
	client corporateProofObjectClient
}

func NewSupportStorage(remote bool) (*SupportStorage, error) {
	store := &SupportStorage{dir: os.Getenv("SUPPORT_FILE_DIR")}
	if store.dir == "" {
		store.dir = "data/support"
	}
	if !remote {
		return store, nil
	}
	endpoint := strings.TrimRight(os.Getenv("SUPPORT_S3_ENDPOINT"), "/")
	key, secret := os.Getenv("SUPPORT_S3_ACCESS_KEY_ID"), os.Getenv("SUPPORT_S3_SECRET_ACCESS_KEY")
	store.bucket = os.Getenv("SUPPORT_S3_BUCKET")
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" || key == "" || secret == "" || store.bucket == "" {
		return nil, errors.New("invalid support object storage configuration")
	}
	region := os.Getenv("SUPPORT_S3_REGION")
	if region == "" {
		region = "auto"
	}
	store.client = s3.NewFromConfig(aws.Config{Region: region, HTTPClient: supportClient, Credentials: aws.NewCredentialsCache(credentials.NewStaticCredentialsProvider(key, secret, ""))}, func(o *s3.Options) { o.BaseEndpoint = aws.String(endpoint); o.UsePathStyle = true })
	return store, nil
}

func (s *SupportStorage) Save(ctx context.Context, src io.ReadSeeker, size int64) (string, error) {
	if size <= 0 || size > MaxSupportFileBytes {
		return "", errors.New("invalid attachment size")
	}
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	id := common.GetUUID()
	if s.client != nil {
		_, err := s.client.PutObject(ctx, &s3.PutObjectInput{Bucket: aws.String(s.bucket), Key: aws.String("support/" + id), Body: src, ContentLength: aws.Int64(size), ContentType: aws.String("application/octet-stream"), IfNoneMatch: aws.String("*")})
		if err != nil {
			return "", err
		}
		return "s3:" + id, nil
	}
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return "", err
	}
	path := filepath.Join(s.dir, id)
	out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return "", err
	}
	_, err = io.CopyN(out, src, size)
	if e := out.Close(); err == nil {
		err = e
	}
	if err != nil {
		_ = os.Remove(path)
		return "", err
	}
	return id, nil
}

func (s *SupportStorage) Open(ctx context.Context, name string) (io.ReadCloser, error) {
	if id, remote := strings.CutPrefix(name, "s3:"); remote {
		if s.client == nil {
			return nil, errors.New("missing support object storage")
		}
		result, err := s.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(s.bucket), Key: aws.String("support/" + filepath.Base(id))})
		if err != nil {
			return nil, err
		}
		if aws.ToInt64(result.ContentLength) > MaxSupportFileBytes {
			result.Body.Close()
			return nil, errors.New("invalid attachment size")
		}
		return result.Body, nil
	}
	return os.Open(filepath.Join(s.dir, filepath.Base(name)))
}

func (s *SupportStorage) Discard(name string) {
	if id, remote := strings.CutPrefix(name, "s3:"); remote {
		if s.client != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(s.bucket), Key: aws.String("support/" + filepath.Base(id))})
			if err != nil {
				common.SysError("support attachment cleanup failed")
			}
		}
		return
	}
	_ = os.Remove(filepath.Join(s.dir, filepath.Base(name)))
}
